package com.focusbloom.app.nativeblocker

import java.util.Locale

/**
 * SocialCatalog — Comprehensive social media, third-party client, cloner,
 * WebAPK, essential system app safeguard, and strict hostname matcher.
 */
object SocialCatalog {

    data class SocialEntry(
        val groupId: String,
        val displayName: String,
        val packages: Set<String>,
        val domains: Set<String>,
        val labelKeywords: Set<String>
    )

    val ENTRIES: List<SocialEntry> = listOf(
        SocialEntry(
            groupId = "instagram",
            displayName = "Instagram",
            packages = setOf(
                "com.instagram.android",
                "com.instagram.lite",
                "com.instagram.barcelona", // Threads
                "com.instander.android",
                "com.aeroinsta.android",
                "com.honista.app",
                "com.myinsta.android",
                "com.insta.pro"
            ),
            domains = setOf("instagram.com", "instagr.am", "threads.net", "threads.com"),
            labelKeywords = setOf("instagram", "instander", "aeroinsta", "honista", "myinsta", "threads")
        ),
        SocialEntry(
            groupId = "tiktok",
            displayName = "TikTok",
            packages = setOf(
                "com.zhiliaoapp.musically",
                "com.ss.android.ugc.trill",
                "com.zhiliaoapp.musically.go",
                "com.ss.android.ugc.aweme",
                "com.ss.android.ugc.trill.go"
            ),
            domains = setOf("tiktok.com", "vm.tiktok.com", "vt.tiktok.com", "tiktokv.com"),
            labelKeywords = setOf("tiktok", "douyin")
        ),
        SocialEntry(
            groupId = "facebook",
            displayName = "Facebook",
            packages = setOf(
                "com.facebook.katana",
                "com.facebook.lite",
                "com.facebook.mlite",
                "com.facebook.orca"
            ),
            domains = setOf("facebook.com", "fb.com", "fb.watch", "messenger.com"),
            labelKeywords = setOf("facebook")
        ),
        SocialEntry(
            groupId = "twitter",
            displayName = "X / Twitter",
            packages = setOf(
                "com.twitter.android",
                "com.twitter.android.lite",
                "com.twidroid",
                "com.dwdesign.tweetings",
                "org.mariotaku.twidere",
                "com.twidere.twiderex"
            ),
            domains = setOf("twitter.com", "x.com", "t.co", "xcancel.com", "nitter.net", "nitter.poast.org"),
            labelKeywords = setOf("twitter", "tweetdeck", "twidere")
        ),
        SocialEntry(
            groupId = "youtube",
            displayName = "YouTube",
            packages = setOf(
                "com.google.android.youtube",
                "com.google.android.apps.youtube.kids",
                "app.revanced.android.youtube",
                "app.rvx.android.youtube",
                "org.schabi.newpipe",
                "com.github.libretube",
                "com.futo.platformplayer", // Grayjay
                "com.teamsmart.videomanager.tv"
            ),
            domains = setOf(
                "youtube.com",
                "youtu.be",
                "youtube-nocookie.com",
                "piped.video",
                "yewtu.be",
                "inv.nadeko.net",
                "invidious.nerdvpn.de"
            ),
            labelKeywords = setOf("youtube", "newpipe", "libretube", "revanced", "grayjay")
        ),
        SocialEntry(
            groupId = "snapchat",
            displayName = "Snapchat",
            packages = setOf("com.snapchat.android"),
            domains = setOf("snapchat.com", "story.snapchat.com"),
            labelKeywords = setOf("snapchat")
        ),
        SocialEntry(
            groupId = "reddit",
            displayName = "Reddit",
            packages = setOf(
                "com.reddit.frontpage",
                "ml.docilealligator.infinityforreddit",
                "ml.docilealligator.infinityforreddit.plus",
                "free.reddit.news",
                "reddit.news",
                "org.quantumbadger.redreader",
                "com.laurencedawson.reddit_sync",
                "com.rubenmayayo.reddit",
                "com.andrewshu.android.reddit"
            ),
            domains = setOf("reddit.com", "redd.it", "old.reddit.com"),
            labelKeywords = setOf("reddit", "redreader")
        ),
        SocialEntry(
            groupId = "pinterest",
            displayName = "Pinterest",
            packages = setOf("com.pinterest", "com.pinterest.twa"),
            domains = setOf("pinterest.com", "pin.it"),
            labelKeywords = setOf("pinterest")
        ),
        SocialEntry(
            groupId = "twitch",
            displayName = "Twitch",
            packages = setOf("tv.twitch.android.app", "com.bttv.android.app", "com.fgl27.twitch"),
            domains = setOf("twitch.tv"),
            labelKeywords = setOf("twitch")
        ),
        SocialEntry(
            groupId = "tumblr",
            displayName = "Tumblr",
            packages = setOf("com.tumblr"),
            domains = setOf("tumblr.com"),
            labelKeywords = setOf("tumblr")
        ),
        SocialEntry(
            groupId = "bluesky",
            displayName = "Bluesky",
            packages = setOf("xyz.blueskyweb.app"),
            domains = setOf("bsky.app", "bsky.social"),
            labelKeywords = setOf("bluesky")
        )
    )

    /** App cloners & web-wrapper containers that smart users use to bypass package blocking */
    val CLONER_AND_WRAPPER_PACKAGES: Set<String> = setOf(
        "com.lbe.parallel.intl",
        "com.lbe.parallel.intl.arm64",
        "com.ludashi.dualspace",
        "com.ludashi.superboost",
        "com.excelliance.multiaccounts",
        "com.excelliance.multiaccount",
        "com.applisto.appcloner",
        "com.applisto.appcloner.premium",
        "com.chimbori.hermitcrab", // Hermit Lite Apps
        "com.cylonid.nativealpha", // Native Alpha
        "com.polestar.super.clone",
        "com.oasisfeng.island",
        "com.catchingnow.icebox",
        "com.parallel.space.lite",
        "com.dualspace.lite",
        "com.cloneapp.parallelspace.dualspace"
    )

    /** Essential system / phone / emergency packages that must NEVER be blocked or listed as blockable */
    val ESSENTIAL_SYSTEM_PREFIXES: Set<String> = setOf(
        "com.focusbloom.app",
        "com.android.dialer",
        "com.google.android.dialer",
        "com.samsung.android.dialer",
        "com.android.phone",
        "com.android.server.telecom",
        "com.android.emergency",
        "com.google.android.apps.safetyhub",
        "com.android.incallui",
        "com.samsung.android.incallui",
        "com.android.systemui",
        "com.android.deskclock",
        "com.google.android.deskclock",
        "com.sec.android.app.clockpackage",
        "com.android.inputmethod",
        "com.google.android.inputmethod"
    )

    val ALL_SOCIAL_PACKAGES: Set<String> = ENTRIES.flatMap { it.packages }.toSet()
    val ALL_SOCIAL_DOMAINS: Set<String> = ENTRIES.flatMap { it.domains }.toSet()

    private val PACKAGE_TO_ENTRY: Map<String, SocialEntry> = buildMap {
        for (entry in ENTRIES) {
            for (pkg in entry.packages) {
                put(pkg, entry)
            }
        }
    }

    fun entryForPackage(packageName: String): SocialEntry? = PACKAGE_TO_ENTRY[packageName]

    fun domainsForPackage(packageName: String): Set<String> {
        return PACKAGE_TO_ENTRY[packageName]?.domains ?: emptySet()
    }

    fun isEssentialPackage(packageName: String): Boolean {
        val lower = packageName.lowercase(Locale.ROOT)
        if (lower == "com.focusbloom.app") return true
        return ESSENTIAL_SYSTEM_PREFIXES.any { lower == it || lower.startsWith("$it.") }
    }

    fun isKnownSocialOrCloner(packageName: String): Boolean {
        return ALL_SOCIAL_PACKAGES.contains(packageName) ||
            CLONER_AND_WRAPPER_PACKAGES.contains(packageName)
    }

    /**
     * Heuristic match for newly installed / modded / WebAPK social apps when blockAllSocial is active.
     */
    fun matchesSocialHeuristic(packageName: String, appLabel: String?): Boolean {
        if (isEssentialPackage(packageName)) return false
        if (isKnownSocialOrCloner(packageName)) return true

        val lowerPkg = packageName.lowercase(Locale.ROOT)
        val lowerLabel = appLabel?.lowercase(Locale.ROOT)?.trim() ?: ""

        // Check cloner/parallel heuristics
        if (lowerPkg.contains("parallel.space") ||
            lowerPkg.contains("dualspace") ||
            lowerPkg.contains("appcloner") ||
            lowerPkg.contains("multiaccount")
        ) {
            return true
        }

        // Check social keywords in package name or WebAPK/app label
        val isWebApk = lowerPkg.startsWith("org.chromium.webapk") ||
            lowerPkg.startsWith("com.sec.android.app.sbrowser.webapk") ||
            lowerPkg.contains(".twa.")

        if (isWebApk && (lowerLabel == "x" || lowerLabel == "x (twitter)")) {
            return true
        }

        for (entry in ENTRIES) {
            for (kw in entry.labelKeywords) {
                if (lowerPkg.contains(kw)) return true
                if (lowerLabel == kw || (isWebApk && lowerLabel.contains(kw))) return true
                if (lowerLabel.startsWith("$kw ") || lowerLabel.endsWith(" $kw")) return true
            }
        }
        return false
    }

    /**
     * Extract strict normalized hostname from a raw URL / URL-bar text.
     * Returns null for search queries (e.g. "how to quit instagram") so searches NEVER false-trigger.
     */
    fun extractHostFromUrlBarText(rawText: String): String? {
        val trimmed = rawText.trim().lowercase(Locale.ROOT)
        if (trimmed.isEmpty() || trimmed.length > 512) return null
        // Spaces mean it's a search query or sentence, not a URL
        if (trimmed.any { it.isWhitespace() }) return null

        val withoutScheme = when {
            trimmed.startsWith("https://") -> trimmed.removePrefix("https://")
            trimmed.startsWith("http://") -> trimmed.removePrefix("http://")
            trimmed.startsWith("about:") || trimmed.startsWith("chrome:") || trimmed.startsWith("file:") -> return null
            else -> trimmed
        }

        val authority = withoutScheme
            .substringBefore('/')
            .substringBefore('?')
            .substringBefore('#')
            .substringAfterLast('@')
            .substringBefore(':')
            .trimEnd('.')

        if (authority.isEmpty() || !authority.contains('.')) return null
        if (!authority.all { it in 'a'..'z' || it in '0'..'9' || it == '.' || it == '-' }) return null

        return normalizeHost(authority)
    }

    /** Study & educational domains that FocusBloom will NEVER block */
    val EDUCATIONAL_ALLOWLIST_DOMAINS: Set<String> = setOf(
        "wikipedia.org",
        "wikimedia.org",
        "wiktionary.org",
        "khanacademy.org",
        "scholar.google.com",
        "docs.google.com",
        "drive.google.com",
        "classroom.google.com",
        "meet.google.com",
        "calendar.google.com",
        "mail.google.com",
        "books.google.com",
        "translate.google.com",
        "github.com",
        "raw.githubusercontent.com",
        "stackoverflow.com",
        "stackexchange.com",
        "coursera.org",
        "edx.org",
        "udemy.com",
        "quizlet.com",
        "wolframalpha.com",
        "arxiv.org",
        "ncbi.nlm.nih.gov",
        "britannica.com",
        "notion.so",
        "canvas.instructure.com",
        "moodle.org",
        "duolingo.com",
        "overleaf.com",
        "desmos.com",
        "geogebra.org",
        "mit.edu",
        "stanford.edu",
        "harvard.edu",
        "developer.android.com",
        "developer.mozilla.org"
    )

    private val EDU_CCTLD_REGEX = Regex("\\.(edu|ac)\\.[a-z]{2}$")

    fun isEducationalAllowedHost(rawHost: String): Boolean {
        val host = normalizeHost(rawHost)
        if (host.isEmpty()) return false
        if (host.endsWith(".edu") || EDU_CCTLD_REGEX.containsMatchIn(host)) {
            return true
        }
        return EDUCATIONAL_ALLOWLIST_DOMAINS.any { allowed ->
            host == allowed || host.endsWith(".$allowed")
        }
    }

    fun normalizeHost(host: String): String {
        var h = host.trim().lowercase(Locale.ROOT)
            .removePrefix("https://")
            .removePrefix("http://")
            .substringBefore('/')
            .substringBefore('?')
            .substringBefore('#')
            .substringBefore(':')
            .trimEnd('.')
        val prefixes = listOf("www.", "m.", "mobile.", "touch.", "web.")
        for (p in prefixes) {
            if (h.startsWith(p) && h.length > p.length + 3) {
                h = h.removePrefix(p)
                break
            }
        }
        return h
    }

    /**
     * Fast O(1) strict domain match: exact host OR parent suffix (.domain).
     * Never matches query strings, substring false positives, or educational sites.
     */
    fun matchesBlockedDomain(rawHostOrUrl: String, blockedDomains: Set<String>): String? {
        if (blockedDomains.isEmpty()) return null
        val trimmed = rawHostOrUrl.trim()
        if (trimmed.isEmpty() || trimmed.any { it.isWhitespace() }) return null
        val host = extractHostFromUrlBarText(trimmed) ?: normalizeHost(trimmed)
        if (host.isEmpty() || !host.contains('.')) return null
        if (isEducationalAllowedHost(host)) return null

        if (blockedDomains.contains(host)) return host
        var dotIdx = host.indexOf('.')
        while (dotIdx != -1) {
            val parent = host.substring(dotIdx + 1)
            if (blockedDomains.contains(parent)) return parent
            dotIdx = host.indexOf('.', dotIdx + 1)
        }
        return null
    }
}
