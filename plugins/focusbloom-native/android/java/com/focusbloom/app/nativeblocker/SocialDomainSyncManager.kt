package com.focusbloom.app.nativeblocker

import android.content.Context
import android.os.Build
import android.util.Log
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors

/**
 * SocialDomainSyncManager — Periodically fetches and caches a free, curated,
 * open-source social-media-only domain list (StevenBlack social-only hosts)
 * so FocusBloom blocks emerging social domains without touching education sites.
 */
object SocialDomainSyncManager {

    private const val TAG = "FocusBloomDomainSync"
    private const val PREFS_NAME = "focusbloom_online_domains_v1"
    private const val KEY_DOMAINS = "synced_domains_csv"
    private const val KEY_LAST_SYNC_MS = "last_sync_utc_ms"
    private const val KEY_ENABLED = "online_sync_enabled"
    private const val KEY_SOURCE_NAME = "source_name"

    const val SOURCE_LABEL = "StevenBlack Social-Only Hosts"
    private const val SOURCE_URL =
        "https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/social-only/hosts"
    private const val MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024 // 2 MB cap
    private const val MAX_DOMAINS = 8000
    private const val SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000L // 24 hours

    private val lock = Any()
    private val executor = Executors.newSingleThreadExecutor()

    @Volatile
    private var memoryCache: Set<String>? = null

    data class SyncStatus(
        val enabled: Boolean,
        val domainCount: Int,
        val lastSyncUtcMs: Long,
        val sourceName: String
    )

    private fun getPrefs(context: Context) =
        (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            context.applicationContext.createDeviceProtectedStorageContext()
        } else {
            context.applicationContext
        }).getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun isEnabled(context: Context): Boolean {
        return getPrefs(context).getBoolean(KEY_ENABLED, true)
    }

    fun setEnabled(context: Context, enabled: Boolean) {
        getPrefs(context).edit().putBoolean(KEY_ENABLED, enabled).apply()
    }

    fun getStatus(context: Context): SyncStatus {
        val prefs = getPrefs(context)
        val domains = getCachedDomains(context)
        return SyncStatus(
            enabled = prefs.getBoolean(KEY_ENABLED, true),
            domainCount = domains.size,
            lastSyncUtcMs = prefs.getLong(KEY_LAST_SYNC_MS, 0L),
            sourceName = prefs.getString(KEY_SOURCE_NAME, SOURCE_LABEL) ?: SOURCE_LABEL
        )
    }

    fun getCachedDomains(context: Context): Set<String> {
        memoryCache?.let { return it }
        synchronized(lock) {
            memoryCache?.let { return it }
            val raw = getPrefs(context).getString(KEY_DOMAINS, null)
            val parsed = if (raw.isNullOrBlank()) {
                emptySet()
            } else {
                raw.split('\n').filter { it.isNotEmpty() }.toHashSet()
            }
            memoryCache = parsed
            return parsed
        }
    }

    fun syncIfStaleAsync(context: Context) {
        if (!isEnabled(context)) return
        val last = getPrefs(context).getLong(KEY_LAST_SYNC_MS, 0L)
        val now = System.currentTimeMillis()
        if (last > 0L && (now - last) < SYNC_INTERVAL_MS && getCachedDomains(context).isNotEmpty()) {
            return
        }
        executor.execute {
            syncNowBlocking(context)
        }
    }

    fun syncNowBlocking(context: Context): Pair<Boolean, String> {
        var conn: HttpURLConnection? = null
        return try {
            val url = URL(SOURCE_URL)
            conn = (url.openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 8000
                readTimeout = 10000
                instanceFollowRedirects = false
                setRequestProperty("User-Agent", "FocusBloom-Android/2.1")
            }
            if (conn.responseCode != 200) {
                return Pair(false, "Domain list server returned HTTP ${conn.responseCode}.")
            }

            val parsed = HashSet<String>(4096)
            var bytesRead = 0
            BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { reader ->
                var line = reader.readLine()
                while (line != null && bytesRead < MAX_DOWNLOAD_BYTES && parsed.size < MAX_DOMAINS) {
                    bytesRead += line.length + 1
                    val trimmed = line.trim()
                    if (trimmed.isNotEmpty() && !trimmed.startsWith("#")) {
                        val parts = trimmed.split(Regex("\\s+"))
                        val rawDomain = if (parts.size >= 2 && (parts[0] == "0.0.0.0" || parts[0] == "127.0.0.1")) {
                            parts[1]
                        } else if (parts.size == 1) {
                            parts[0]
                        } else {
                            ""
                        }
                        val host = SocialCatalog.normalizeHost(rawDomain)
                        if (host.contains('.') &&
                            host.length <= 120 &&
                            host != "localhost" &&
                            host != "0.0.0.0" &&
                            !SocialCatalog.isEducationalAllowedHost(host) &&
                            host.all { it.isLetterOrDigit() || it == '.' || it == '-' }
                        ) {
                            parsed.add(host)
                        }
                    }
                    line = reader.readLine()
                }
            }

            if (parsed.size < 50) {
                return Pair(false, "Downloaded list was unexpectedly small (${parsed.size} domains).")
            }

            synchronized(lock) {
                val now = System.currentTimeMillis()
                getPrefs(context).edit()
                    .putString(KEY_DOMAINS, parsed.joinToString("\n"))
                    .putLong(KEY_LAST_SYNC_MS, now)
                    .putString(KEY_SOURCE_NAME, SOURCE_LABEL)
                    .apply()
                memoryCache = parsed
            }
            Log.i(TAG, "Synced ${parsed.size} social domains from $SOURCE_LABEL")
            Pair(true, "Synced ${parsed.size} social media domains (educational sites protected).")
        } catch (e: Exception) {
            Log.w(TAG, "Online domain sync failed: ${e.message}")
            Pair(false, "Could not reach domain list right now. Built-in shield remains active.")
        } finally {
            conn?.disconnect()
        }
    }
}
