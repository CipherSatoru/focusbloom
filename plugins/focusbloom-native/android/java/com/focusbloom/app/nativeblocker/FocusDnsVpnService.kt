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
        private const val VPN_CHANNEL_ID = "focusbloom_dns_vpn_channel"
        private const val VPN_NOTIFICATION_ID = 4110
        private const val LOCAL_TUN_IPV4 = "10.111.222.1"
        private const val VIRTUAL_DNS_IPV4 = "10.111.222.2"
        private const val LOCAL_TUN_IPV6 = "fd00:1:fd00:1::1"
        private const val VIRTUAL_DNS_IPV6 = "fd00:1:fd00:1::2"
        private const val UPSTREAM_DNS_PRIMARY = "1.1.1.1"
        private const val UPSTREAM_DNS_FALLBACK = "8.8.8.8"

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
            nm.createNotificationChannel(
                NotificationChannel(
                    VPN_CHANNEL_ID,
                    "Network Domain Shield",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "Runs locally on your device to block social media websites."
                    setShowBadge(false)
                }
            )
        }
        val notification = NotificationCompat.Builder(this, VPN_CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_focus_shield)
            .setContentTitle("Focus Blossom Network Shield")
            .setContentText("Blocking social websites locally on your device")
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(VPN_NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(VPN_NOTIFICATION_ID, notification)
        }
    }

    private fun startTunnel() {
        try {
            val builder = Builder()
                .setSession("Focus Blossom Domain Shield")
                .addAddress(LOCAL_TUN_IPV4, 32)
                .addRoute(VIRTUAL_DNS_IPV4, 32)
                .addDnsServer(VIRTUAL_DNS_IPV4)
                .setMtu(1500)

            // Dual-stack IPv6 virtual DNS route closes IPv6 DNS leaks on 4G/5G/Wi-Fi
            try {
                builder
                    .addAddress(LOCAL_TUN_IPV6, 128)
                    .addRoute(VIRTUAL_DNS_IPV6, 128)
                    .addDnsServer(VIRTUAL_DNS_IPV6)
            } catch (_: Exception) {
            }

            try {
                builder.addDisallowedApplication(packageName)
            } catch (_: Exception) {
            }

            vpnInterface = builder.establish() ?: return
            running = true
            isRunning = true
            forwardPool = Executors.newFixedThreadPool(4)

            readerThread = Thread({ runPacketLoop() }, "FocusDnsVpnReader").apply {
                isDaemon = true
                start()
            }
        } catch (_: Exception) {
            stopVpn()
        }
    }

    private fun stopVpn() {
        running = false
        isRunning = false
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
        if (packet.size < 48) return // 40-byte IPv6 header + 8-byte UDP header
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
        val blockedDomains = BlockerEngine.getActiveBlockedDomains(this)
        return if (parsed != null && SocialCatalog.matchesBlockedDomain(parsed.first, blockedDomains) != null) {
            BlockerEngine.recordBlockedAttempt(this, parsed.first)
            buildNxDomainResponse(dnsQuery, parsed.second)
        } else {
            forwardDnsQuery(dnsQuery)
        }
    }

    /**
     * Parses QNAME and returns Pair(domain, questionEndOffset) where questionEndOffset
     * points immediately after QNAME + null terminator + QTYPE(2) + QCLASS(2).
     */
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
        val questionEnd = pos + 4 // QTYPE (2) + QCLASS (2)
        if (labels.isEmpty() || questionEnd > dns.size) return null
        return Pair(labels.joinToString(".").lowercase(Locale.ROOT), questionEnd)
    }

    /**
     * RFC 1035 compliant NXDOMAIN response: truncates strictly at questionEndOffset
     * (stripping trailing EDNS0 OPT record bytes when ARCOUNT is zeroed).
     */
    private fun buildNxDomainResponse(query: ByteArray, questionEndOffset: Int): ByteArray {
        val resp = query.copyOfRange(0, questionEndOffset)
        resp[2] = ((query[2].toInt() and 0x01) or 0x81).toByte() // QR=1, RD preserved, RA=1
        resp[3] = 0x83.toByte() // RA=1, RCODE=3 (NXDOMAIN)
        // QDCOUNT = 1, ANCOUNT = 0, NSCOUNT = 0, ARCOUNT = 0
        resp[4] = 0; resp[5] = 1
        resp[6] = 0; resp[7] = 0
        resp[8] = 0; resp[9] = 0
        resp[10] = 0; resp[11] = 0
        return resp
    }

    private fun forwardDnsQuery(query: ByteArray): ByteArray? {
        for (upstream in listOf(UPSTREAM_DNS_PRIMARY, UPSTREAM_DNS_FALLBACK)) {
            var socket: DatagramSocket? = null
            try {
                socket = DatagramSocket()
                protect(socket)
                socket.soTimeout = 2000
                val addr = InetAddress.getByName(upstream)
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
        val totalLen = 20 + 8 + payload.size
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
        buf.putShort((8 + payload.size).toShort())
        buf.putShort(0.toShort())
        buf.put(payload)

        val arr = buf.array()
        val checksum = computeChecksum(arr, 0, 20)
        arr[10] = ((checksum ushr 8) and 0xFF).toByte()
        arr[11] = (checksum and 0xFF).toByte()
        return arr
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
        // IPv6 header (40 bytes)
        buf.putInt(0x60000000) // Version 6
        buf.putShort(udpLen.toShort())
        buf.put(17.toByte()) // Next Header = UDP
        buf.put(64.toByte()) // Hop Limit
        buf.put(srcIp)
        buf.put(dstIp)

        // UDP header (8 bytes)
        buf.putShort(srcPort.toShort())
        buf.putShort(dstPort.toShort())
        buf.putShort(udpLen.toShort())
        buf.putShort(0.toShort()) // Checksum placeholder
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
