package com.focusbloom.app.nativeblocker

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import androidx.core.app.NotificationCompat
import com.focusbloom.app.R
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.nio.ByteBuffer
import java.util.Locale
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * FocusDnsVpnService — Lightweight, 100% local, zero-cloud dual-stack (IPv4 + IPv6) DNS-only VPN.
 *
 * Security & Reliability guarantees (B5 / M2 / m4):
 * - Dual-stack IPv4 (`10.111.222.2/32`) + IPv6 (`fd00:1:fd00:1::2/128`) closes IPv6 cellular/Wi-Fi DNS leaks.
 * - Strict RFC 1035 NXDOMAIN truncation to `questionEndOffset` (strips trailing EDNS0 OPT bytes).
 * - Multi-threaded forwarding pool (`Executors.newFixedThreadPool(4)`) prevents single-query timeouts
 *   from stalling concurrent DNS lookups.
 * - Safe `stop(context)` returns early when not running and never throws background IllegalStateException.
 */
class FocusDnsVpnService : VpnService() {

    companion object {
        const val ACTION_START = "com.focusbloom.app.DNS_VPN_START"
        const val ACTION_STOP = "com.focusbloom.app.DNS_VPN_STOP"
        private const val LEGACY_VPN_CHANNEL_ID = "focusbloom_dns_vpn_channel"
        private const val VPN_CHANNEL_ID = ProtectionWatchdogService.CHANNEL_ID
        private const val VPN_NOTIFICATION_ID = 4110
        private const val LOCAL_TUN_IPV4 = "10.111.222.1"
        private const val VIRTUAL_DNS_IPV4 = "10.111.222.2"
        private const val LOCAL_TUN_IPV6 = "fd00:1:fd00:1::1"
        private const val VIRTUAL_DNS_IPV6 = "fd00:1:fd00:1::2"
        private const val UPSTREAM_DNS_PRIMARY = "1.1.1.1"
        private const val UPSTREAM_DNS_FALLBACK = "8.8.8.8"
        private const val UPSTREAM_DNS_IPV6_PRIMARY = "2606:4700:4700::1111"
        private const val UPSTREAM_DNS_IPV6_FALLBACK = "2001:4860:4860::8888"

        @Volatile
        var isRunning: Boolean = false
            private set

        fun start(context: Context) {
            if (!BlockerEngine.isUserUnlocked(context)) return
            try {
                val intent = Intent(context.applicationContext, FocusDnsVpnService::class.java).apply {
                    action = ACTION_START
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.applicationContext.startForegroundService(intent)
                } else {
                    context.applicationContext.startService(intent)
                }
            } catch (_: Exception) {
            }
        }

        fun stop(context: Context) {
            if (!isRunning) return
            try {
                val intent = Intent(context.applicationContext, FocusDnsVpnService::class.java).apply {
                    action = ACTION_STOP
                }
                context.applicationContext.startService(intent)
            } catch (_: Exception) {
            }
        }
    }

    private var vpnInterface: ParcelFileDescriptor? = null
    private var readerThread: Thread? = null
    private var forwardPool: ExecutorService? = null
    private var networkCallback: android.net.ConnectivityManager.NetworkCallback? = null

    @Volatile
    private var tunnelHasIpv6: Boolean = false

    @Volatile
    private var running = false

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            val plan = BlockerEngine.getPlan(this)
            if (plan == null || !plan.isLocked || !plan.networkDnsShieldEnabled) {
                stopVpn()
                stopSelf()
            }
            return START_NOT_STICKY
        }

        startVpnForeground()
        if (!running) {
            startTunnel()
        }
        return START_STICKY
    }

    override fun onRevoke() {
        stopVpn()
        super.onRevoke()
    }

    override fun onDestroy() {
        stopVpn()
        super.onDestroy()
    }

    private fun startVpnForeground() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            try {
                nm.deleteNotificationChannel(LEGACY_VPN_CHANNEL_ID)
            } catch (_: Exception) {
            }
            nm.createNotificationChannel(
                NotificationChannel(
                    VPN_CHANNEL_ID,
                    "Background Protection (Silent)",
                    NotificationManager.IMPORTANCE_MIN
                ).apply {
                    description = "Minimized silent indicator required by Android while FocusBloom guards your plan."
                    setShowBadge(false)
                    setSound(null, null)
                    enableVibration(false)
                }
            )
        }
        val notification = NotificationCompat.Builder(this, VPN_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_focus_shield)
            .setContentTitle("FocusBloom Website Shield")
            .setContentText("Filtering blocked social domains locally")
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setLocalOnly(true)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(VPN_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(VPN_NOTIFICATION_ID, notification)
        }
    }

    private fun getUnderlyingInternetNetworks(): List<android.net.Network> {
        return try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager ?: return emptyList()
            @Suppress("DEPRECATION")
            val all = cm.allNetworks ?: return emptyList()
            all.filter { net ->
                val caps = cm.getNetworkCapabilities(net) ?: return@filter false
                caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                    !caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN)
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun hasActiveIpv6(): Boolean {
        return try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager ?: return false
            for (net in getUnderlyingInternetNetworks()) {
                val lp = cm.getLinkProperties(net) ?: continue
                if (lp.linkAddresses.any { it.address is java.net.Inet6Address && !it.address.isLinkLocalAddress }) {
                    return true
                }
            }
            false
        } catch (_: Exception) {
            false
        }
    }

    private fun getUpstreamDnsList(): List<InetAddress> {
        val list = mutableListOf<InetAddress>()
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager
            if (cm != null) {
                for (net in getUnderlyingInternetNetworks()) {
                    val lp = cm.getLinkProperties(net) ?: continue
                    lp.dnsServers.forEach { addr ->
                        val host = addr.hostAddress ?: ""
                        if (host != VIRTUAL_DNS_IPV4 &&
                            host != VIRTUAL_DNS_IPV6 &&
                            host != LOCAL_TUN_IPV4 &&
                            host != LOCAL_TUN_IPV6
                        ) {
                            list.add(addr)
                        }
                    }
                }
            }
        } catch (_: Exception) {
        }
        try {
            list.add(InetAddress.getByName(UPSTREAM_DNS_FALLBACK))
            list.add(InetAddress.getByName(UPSTREAM_DNS_PRIMARY))
            if (hasActiveIpv6()) {
                list.add(InetAddress.getByName(UPSTREAM_DNS_IPV6_PRIMARY))
                list.add(InetAddress.getByName(UPSTREAM_DNS_IPV6_FALLBACK))
            }
        } catch (_: Exception) {
        }
        return list.distinctBy { it.hostAddress }
    }

    private fun registerUnderlyingNetworkCallback() {
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager ?: return
            unregisterUnderlyingNetworkCallback()
            val req = android.net.NetworkRequest.Builder()
                .addCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .addCapability(android.net.NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
                .build()
            val cb = object : android.net.ConnectivityManager.NetworkCallback() {
                override fun onLinkPropertiesChanged(
                    network: android.net.Network,
                    linkProperties: android.net.LinkProperties
                ) {
                    if (!running) return
                    val nowIpv6 = hasActiveIpv6()
                    if (nowIpv6 != tunnelHasIpv6) {
                        restartTunnelSafely()
                    }
                }
            }
            networkCallback = cb
            cm.registerNetworkCallback(req, cb)
        } catch (_: Exception) {
        }
    }

    private fun unregisterUnderlyingNetworkCallback() {
        val cb = networkCallback ?: return
        networkCallback = null
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? android.net.ConnectivityManager
            cm?.unregisterNetworkCallback(cb)
        } catch (_: Exception) {
        }
    }

    @Synchronized
    private fun restartTunnelSafely() {
        if (!running) return
        stopVpn()
        startTunnel()
    }

    @Synchronized
    private fun startTunnel() {
        try {
            val builder = Builder()
                .setSession("FocusBloom Domain Shield")
                .addAddress(LOCAL_TUN_IPV4, 32)
                .addRoute(VIRTUAL_DNS_IPV4, 32)
                .addDnsServer(VIRTUAL_DNS_IPV4)
                .setMtu(1500)

            // Attach IPv6 virtual DNS whenever an underlying non-VPN network carries global IPv6
            val ipv6Active = hasActiveIpv6()
            var attachedIpv6 = false
            if (ipv6Active) {
                try {
                    builder
                        .addAddress(LOCAL_TUN_IPV6, 128)
                        .addRoute(VIRTUAL_DNS_IPV6, 128)
                        .addDnsServer(VIRTUAL_DNS_IPV6)
                    attachedIpv6 = true
                } catch (_: Exception) {
                }
            }

            try {
                builder.addDisallowedApplication(packageName)
            } catch (_: Exception) {
            }

            vpnInterface = builder.establish() ?: return
            tunnelHasIpv6 = attachedIpv6
            running = true
            isRunning = true
            forwardPool = Executors.newFixedThreadPool(8)

            readerThread = Thread({ runPacketLoop() }, "FocusDnsVpnReader").apply {
                isDaemon = true
                start()
            }
            registerUnderlyingNetworkCallback()
        } catch (_: Exception) {
            stopVpn()
        }
    }

    @Synchronized
    private fun stopVpn() {
        running = false
        isRunning = false
        tunnelHasIpv6 = false
        unregisterUnderlyingNetworkCallback()
        try {
            vpnInterface?.close()
        } catch (_: Exception) {
        }
        vpnInterface = null
        readerThread?.interrupt()
        readerThread = null
        forwardPool?.shutdownNow()
        forwardPool = null
    }

    private fun runPacketLoop() {
        val pfd = vpnInterface ?: return
        val input = FileInputStream(pfd.fileDescriptor)
        val output = FileOutputStream(pfd.fileDescriptor)
        val buffer = ByteArray(2048)

        while (running && !Thread.currentThread().isInterrupted) {
            val len = try {
                input.read(buffer)
            } catch (_: Exception) {
                break
            }
            if (len <= 0) continue
            val packetCopy = buffer.copyOfRange(0, len)
            val pool = forwardPool ?: break
            try {
                pool.execute {
                    try {
                        handleIpUdpPacket(packetCopy, output)
                    } catch (_: Exception) {
                    }
                }
            } catch (_: Exception) {
                break
            }
        }
    }

    private fun handleIpUdpPacket(packet: ByteArray, output: FileOutputStream) {
        if (packet.size < 28) return
        val version = (packet[0].toInt() ushr 4) and 0x0F
        if (version == 4) {
            handleIpv4Udp(packet, output)
        } else if (version == 6) {
            handleIpv6Udp(packet, output)
        }
    }

    private fun handleIpv4Udp(packet: ByteArray, output: FileOutputStream) {
        val ihl = (packet[0].toInt() and 0x0F) * 4
        val protocol = packet[9].toInt() and 0xFF
        if (protocol != 17 || packet.size < ihl + 8) return

        val dstPort = ((packet[ihl + 2].toInt() and 0xFF) shl 8) or (packet[ihl + 3].toInt() and 0xFF)
        if (dstPort != 53) return

        val srcPort = ((packet[ihl].toInt() and 0xFF) shl 8) or (packet[ihl + 1].toInt() and 0xFF)
        val dnsQuery = packet.copyOfRange(ihl + 8, packet.size)
        val dnsResponse = resolveOrBlockDns(dnsQuery) ?: return

        val reply = buildIpv4UdpReply(
            srcIp = packet.copyOfRange(16, 20),
            dstIp = packet.copyOfRange(12, 16),
            srcPort = dstPort,
            dstPort = srcPort,
            payload = dnsResponse
        )
        synchronized(output) {
            if (running) output.write(reply)
        }
    }

    private fun handleIpv6Udp(packet: ByteArray, output: FileOutputStream) {
        if (packet.size < 48) return
        val nextHeader = packet[6].toInt() and 0xFF
        if (nextHeader != 17) return

        val dstPort = ((packet[42].toInt() and 0xFF) shl 8) or (packet[43].toInt() and 0xFF)
        if (dstPort != 53) return

        val srcPort = ((packet[40].toInt() and 0xFF) shl 8) or (packet[41].toInt() and 0xFF)
        val dnsQuery = packet.copyOfRange(48, packet.size)
        val dnsResponse = resolveOrBlockDns(dnsQuery) ?: return

        val reply = buildIpv6UdpReply(
            srcIp = packet.copyOfRange(24, 40),
            dstIp = packet.copyOfRange(8, 24),
            srcPort = dstPort,
            dstPort = srcPort,
            payload = dnsResponse
        )
        synchronized(output) {
            if (running) output.write(reply)
        }
    }

    private fun resolveOrBlockDns(dnsQuery: ByteArray): ByteArray? {
        if (dnsQuery.size < 12) return null
        val parsed = parseDnsQuestion(dnsQuery)
        if (parsed != null && !SocialCatalog.isEducationalAllowedHost(parsed.first)) {
            val blockedDomains = BlockerEngine.getActiveBlockedDomains(this)
            if (SocialCatalog.matchesBlockedDomain(parsed.first, blockedDomains) != null) {
                BlockerEngine.recordBlockedAttempt(this, parsed.first)
                return buildNxDomainResponse(dnsQuery, parsed.second)
            }
        }
        return forwardDnsQuery(dnsQuery)
    }

    private fun parseDnsQuestion(dns: ByteArray): Pair<String, Int>? {
        if (dns.size < 17) return null
        val labels = mutableListOf<String>()
        var pos = 12
        while (pos < dns.size) {
            val len = dns[pos].toInt() and 0xFF
            if (len == 0) {
                pos += 1
                break
            }
            if ((len and 0xC0) != 0 || pos + 1 + len > dns.size) return null
            labels.add(String(dns, pos + 1, len, Charsets.US_ASCII))
            pos += 1 + len
        }
        val questionEnd = pos + 4
        if (labels.isEmpty() || questionEnd > dns.size) return null
        return Pair(labels.joinToString(".").lowercase(Locale.ROOT), questionEnd)
    }

    private fun buildNxDomainResponse(query: ByteArray, questionEndOffset: Int): ByteArray {
        val resp = query.copyOfRange(0, questionEndOffset)
        resp[2] = ((query[2].toInt() and 0x01) or 0x81).toByte()
        resp[3] = 0x83.toByte()
        resp[4] = 0; resp[5] = 1
        resp[6] = 0; resp[7] = 0
        resp[8] = 0; resp[9] = 0
        resp[10] = 0; resp[11] = 0
        return resp
    }

    private fun forwardDnsQuery(query: ByteArray): ByteArray? {
        for (addr in getUpstreamDnsList()) {
            var socket: DatagramSocket? = null
            try {
                socket = DatagramSocket()
                if (!protect(socket)) {
                    socket.close()
                    continue
                }
                socket.soTimeout = 2500
                socket.send(DatagramPacket(query, query.size, addr, 53))
                val respBuf = ByteArray(1500)
                val respPkt = DatagramPacket(respBuf, respBuf.size)
                socket.receive(respPkt)
                return respBuf.copyOfRange(0, respPkt.length)
            } catch (_: Exception) {
            } finally {
                socket?.close()
            }
        }
        return null
    }

    private fun buildIpv4UdpReply(
        srcIp: ByteArray,
        dstIp: ByteArray,
        srcPort: Int,
        dstPort: Int,
        payload: ByteArray
    ): ByteArray {
        val udpLen = 8 + payload.size
        val totalLen = 20 + udpLen
        val buf = ByteBuffer.allocate(totalLen)
        buf.put(0x45.toByte())
        buf.put(0x00.toByte())
        buf.putShort(totalLen.toShort())
        buf.putShort(0.toShort())
        buf.putShort(0x4000.toShort())
        buf.put(64.toByte())
        buf.put(17.toByte())
        buf.putShort(0.toShort())
        buf.put(srcIp)
        buf.put(dstIp)

        buf.putShort(srcPort.toShort())
        buf.putShort(dstPort.toShort())
        buf.putShort(udpLen.toShort())
        buf.putShort(0.toShort())
        buf.put(payload)

        val arr = buf.array()
        val ipChecksum = computeChecksum(arr, 0, 20)
        arr[10] = ((ipChecksum ushr 8) and 0xFF).toByte()
        arr[11] = (ipChecksum and 0xFF).toByte()

        val udpChecksum = computeIpv4UdpChecksum(srcIp, dstIp, arr, 20, udpLen)
        arr[26] = ((udpChecksum ushr 8) and 0xFF).toByte()
        arr[27] = (udpChecksum and 0xFF).toByte()
        return arr
    }

    private fun computeIpv4UdpChecksum(
        srcIp: ByteArray,
        dstIp: ByteArray,
        packet: ByteArray,
        udpOffset: Int,
        udpLen: Int
    ): Int {
        var sum = 0
        for (i in 0 until 4 step 2) {
            sum += ((srcIp[i].toInt() and 0xFF) shl 8) or (srcIp[i + 1].toInt() and 0xFF)
            sum += ((dstIp[i].toInt() and 0xFF) shl 8) or (dstIp[i + 1].toInt() and 0xFF)
        }
        sum += 17
        sum += udpLen
        var i = udpOffset
        val end = udpOffset + udpLen
        while (i < end) {
            val high = packet[i].toInt() and 0xFF
            val low = if (i + 1 < end) packet[i + 1].toInt() and 0xFF else 0
            sum += (high shl 8) or low
            i += 2
        }
        while ((sum ushr 16) != 0) {
            sum = (sum and 0xFFFF) + (sum ushr 16)
        }
        val res = sum.inv() and 0xFFFF
        return if (res == 0) 0xFFFF else res
    }

    private fun buildIpv6UdpReply(
        srcIp: ByteArray,
        dstIp: ByteArray,
        srcPort: Int,
        dstPort: Int,
        payload: ByteArray
    ): ByteArray {
        val udpLen = 8 + payload.size
        val buf = ByteBuffer.allocate(40 + udpLen)
        buf.putInt(0x60000000)
        buf.putShort(udpLen.toShort())
        buf.put(17.toByte())
        buf.put(64.toByte())
        buf.put(srcIp)
        buf.put(dstIp)

        buf.putShort(srcPort.toShort())
        buf.putShort(dstPort.toShort())
        buf.putShort(udpLen.toShort())
        buf.putShort(0.toShort())
        buf.put(payload)

        val arr = buf.array()
        val udpChecksum = computeIpv6UdpChecksum(srcIp, dstIp, arr, 40, udpLen)
        arr[46] = ((udpChecksum ushr 8) and 0xFF).toByte()
        arr[47] = (udpChecksum and 0xFF).toByte()
        return arr
    }

    private fun computeChecksum(data: ByteArray, offset: Int, length: Int): Int {
        var sum = 0
        var i = offset
        val end = offset + length
        while (i < end) {
            val high = data[i].toInt() and 0xFF
            val low = if (i + 1 < end) data[i + 1].toInt() and 0xFF else 0
            sum += (high shl 8) or low
            i += 2
        }
        while ((sum ushr 16) != 0) {
            sum = (sum and 0xFFFF) + (sum ushr 16)
        }
        return sum.inv() and 0xFFFF
    }

    private fun computeIpv6UdpChecksum(
        srcIp: ByteArray,
        dstIp: ByteArray,
        packet: ByteArray,
        udpOffset: Int,
        udpLen: Int
    ): Int {
        val pseudo = ByteBuffer.allocate(40 + udpLen)
        pseudo.put(srcIp)
        pseudo.put(dstIp)
        pseudo.putInt(udpLen)
        pseudo.put(0.toByte()); pseudo.put(0.toByte()); pseudo.put(0.toByte()); pseudo.put(17.toByte())
        pseudo.put(packet, udpOffset, udpLen)
        val res = computeChecksum(pseudo.array(), 0, pseudo.capacity())
        return if (res == 0) 0xFFFF else res
    }
}
