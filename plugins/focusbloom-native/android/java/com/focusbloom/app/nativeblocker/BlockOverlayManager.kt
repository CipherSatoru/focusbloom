package com.focusbloom.app.nativeblocker

import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import com.focusbloom.app.R

/**
 * BlockOverlayManager — Full-screen calm native Android blocking overlay +
 * compact non-blocking top banner for in-browser blocked tab redirects.
 *
 * Anti-AI & Zero-Loophole guarantees:
 * - NO "Ignore" button, NO "5 more minutes" button, NO emojis.
 * - Matches FocusBloom's exact Material 3 / Gemini light (#F0F4F9) & dark (#131314)
 *   WCAG AA palette, clean sans-serif display heading, pill CTA, and botanical shield icon.
 * - Full-screen overlay has a single action: "Return to Focus" (sends user cleanly back to Home screen).
 * - Web tab redirects use `showBriefBanner(...)` (`FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCHABLE`) so
 *   FocusBloom closes/replaces the blocked tab without locking the user out of their browser.
 */
object BlockOverlayManager {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var currentOverlay: View? = null
    private var currentBanner: View? = null
    private var bannerDismissRunnable: Runnable? = null
    private var lastShownElapsedMs: Long = 0L
    private var lastBannerElapsedMs: Long = 0L

    fun show(
        context: Context,
        title: String,
        message: String,
        subtitleBadge: String = "FocusBloom Shield",
        isTamperAlert: Boolean = false,
        coinActionLabel: String? = null,
        coinHintText: String? = null,
        onCoinRedeem: (() -> Unit)? = null,
        onReturnHome: () -> Unit
    ) {
        mainHandler.post {
            try {
                val now = SystemClock.elapsedRealtime()
                if (currentOverlay != null && now - lastShownElapsedMs < 600L) return@post
                lastShownElapsedMs = now

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
                    onReturnHome()
                    return@post
                }
                dismissImmediate(context)
                dismissBannerImmediate(context)

                val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
                val isDark = resolveIsDark(context)

                val bgColor = Color.parseColor(if (isDark) "#131314" else "#F0F4F9")
                val cardBg = Color.parseColor(if (isDark) "#1E1F20" else "#FFFFFF")
                val cardBorder = Color.parseColor(if (isDark) "#333537" else "#E1E5EB")
                val inkPrimary = Color.parseColor(if (isDark) "#E3E3E3" else "#1F1F1F")
                val inkSecondary = Color.parseColor(if (isDark) "#C4C7C5" else "#444746")
                val badgeBg = Color.parseColor(
                    when {
                        isTamperAlert && isDark -> "#3C1E1E"
                        isTamperAlert -> "#FCE8E6"
                        isDark -> "#1D2C44"
                        else -> "#E8F0FE"
                    }
                )
                val badgeInk = Color.parseColor(
                    when {
                        isTamperAlert && isDark -> "#F28B82"
                        isTamperAlert -> "#C5221F"
                        isDark -> "#8AB4F8"
                        else -> "#1A73E8"
                    }
                )
                val btnBg = Color.parseColor(if (isDark) "#8AB4F8" else "#1A73E8")
                val btnInk = Color.parseColor(if (isDark) "#041E49" else "#FFFFFF")
                val coinBg = Color.parseColor(if (isDark) "#382C14" else "#FEF7E0")
                val coinInk = Color.parseColor(if (isDark) "#FDD663" else "#9A6700")
                val coinBorder = Color.parseColor(if (isDark) "#634D1E" else "#F5D07B")

                fun dp(value: Int): Int = TypedValue.applyDimension(
                    TypedValue.COMPLEX_UNIT_DIP,
                    value.toFloat(),
                    context.resources.displayMetrics
                ).toInt()

                val root = LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER
                    setBackgroundColor(bgColor)
                    setPadding(dp(24), dp(48), dp(24), dp(48))
                    isClickable = true
                    isFocusable = true
                    isFocusableInTouchMode = true
                    setOnKeyListener { _, keyCode, event ->
                        if (keyCode == android.view.KeyEvent.KEYCODE_BACK &&
                            event.action == android.view.KeyEvent.ACTION_UP
                        ) {
                            dismissImmediate(context)
                            onReturnHome()
                            true
                        } else {
                            false
                        }
                    }
                }

                val card = LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.START
                    setPadding(dp(24), dp(28), dp(24), dp(28))
                    background = GradientDrawable().apply {
                        setColor(cardBg)
                        cornerRadius = dp(24).toFloat()
                        setStroke(dp(1), cardBorder)
                    }
                }

                // Top badge row with custom VectorDrawable shield icon
                val badgeRow = LinearLayout(context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    setPadding(dp(12), dp(6), dp(12), dp(6))
                    background = GradientDrawable().apply {
                        setColor(badgeBg)
                        cornerRadius = dp(20).toFloat()
                    }
                }

                val iconView = ImageView(context).apply {
                    setImageResource(R.drawable.ic_focus_shield)
                    setColorFilter(badgeInk)
                    layoutParams = LinearLayout.LayoutParams(dp(16), dp(16)).apply {
                        marginEnd = dp(8)
                    }
                }
                val badgeText = TextView(context).apply {
                    text = subtitleBadge
                    setTextColor(badgeInk)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                    typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                }
                badgeRow.addView(iconView)
                badgeRow.addView(badgeText)
                card.addView(badgeRow, LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(20) })

                val titleView = TextView(context).apply {
                    text = title
                    setTextColor(inkPrimary)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
                    typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                    setLineSpacing(dp(4).toFloat(), 1f)
                }
                card.addView(titleView, LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(12) })

                val msgView = TextView(context).apply {
                    text = message
                    setTextColor(inkSecondary)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                    typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL)
                    setLineSpacing(dp(5).toFloat(), 1f)
                }
                card.addView(msgView, LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(24) })

                val returnBtn = TextView(context).apply {
                    text = "Return to Focus"
                    setTextColor(btnInk)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                    typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                    gravity = Gravity.CENTER
                    setPadding(dp(20), dp(14), dp(20), dp(14))
                    background = GradientDrawable().apply {
                        setColor(btnBg)
                        cornerRadius = dp(999).toFloat()
                    }
                    setOnClickListener {
                        dismissImmediate(context)
                        onReturnHome()
                    }
                }
                card.addView(returnBtn, LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ))

                if (!coinActionLabel.isNullOrBlank() && onCoinRedeem != null) {
                    var armedForConfirm = false
                    val coinBtn = TextView(context).apply {
                        text = coinActionLabel
                        setTextColor(coinInk)
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                        gravity = Gravity.CENTER
                        setPadding(dp(18), dp(12), dp(18), dp(12))
                        background = GradientDrawable().apply {
                            setColor(coinBg)
                            cornerRadius = dp(999).toFloat()
                            setStroke(dp(1), coinBorder)
                        }
                        setOnClickListener {
                            if (!armedForConfirm) {
                                armedForConfirm = true
                                text = "Tap again to confirm (−3 Gold Coins)"
                                return@setOnClickListener
                            }
                            dismissImmediate(context)
                            onCoinRedeem()
                        }
                    }
                    card.addView(coinBtn, LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ).apply { topMargin = dp(12) })
                } else if (!coinHintText.isNullOrBlank()) {
                    val hintView = TextView(context).apply {
                        text = coinHintText
                        setTextColor(inkSecondary)
                        setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                        gravity = Gravity.CENTER
                    }
                    card.addView(hintView, LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ).apply { topMargin = dp(14) })
                }

                root.addView(card, LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ))

                val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                } else {
                    @Suppress("DEPRECATION")
                    WindowManager.LayoutParams.TYPE_PHONE
                }

                val params = WindowManager.LayoutParams(
                    WindowManager.LayoutParams.MATCH_PARENT,
                    WindowManager.LayoutParams.MATCH_PARENT,
                    overlayType,
                    WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                        WindowManager.LayoutParams.FLAG_FULLSCREEN,
                    PixelFormat.OPAQUE
                ).apply {
                    gravity = Gravity.TOP or Gravity.START
                }

                wm.addView(root, params)
                currentOverlay = root
            } catch (_: Exception) {
                onReturnHome()
            }
        }
    }

    /**
     * Non-blocking, auto-dismissing top pill banner for in-browser blocked tab replacements.
     * Uses WRAP_CONTENT width + FLAG_NOT_FOCUSABLE | FLAG_NOT_TOUCHABLE so browser toolbar edges stay tappable.
     */
    fun showBriefBanner(
        context: Context,
        title: String,
        subtitle: String,
        durationMs: Long = 2600L
    ) {
        mainHandler.post {
            try {
                val now = SystemClock.elapsedRealtime()
                if (currentBanner != null && now - lastBannerElapsedMs < 500L) return@post
                lastBannerElapsedMs = now

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
                    Toast.makeText(context.applicationContext, "$title — $subtitle", Toast.LENGTH_SHORT).show()
                    return@post
                }

                dismissBannerImmediate(context)

                val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
                val isDark = resolveIsDark(context)
                val pillBg = Color.parseColor(if (isDark) "#1E1F20" else "#FFFFFF")
                val pillBorder = Color.parseColor(if (isDark) "#333537" else "#D3DCE6")
                val inkPrimary = Color.parseColor(if (isDark) "#E3E3E3" else "#1F1F1F")
                val inkSecondary = Color.parseColor(if (isDark) "#C4C7C5" else "#444746")
                val accentInk = Color.parseColor(if (isDark) "#8AB4F8" else "#1A73E8")

                fun dp(value: Int): Int = TypedValue.applyDimension(
                    TypedValue.COMPLEX_UNIT_DIP,
                    value.toFloat(),
                    context.resources.displayMetrics
                ).toInt()

                val statusBarResId = context.resources.getIdentifier("status_bar_height", "dimen", "android")
                val statusBarPx = if (statusBarResId > 0) {
                    context.resources.getDimensionPixelSize(statusBarResId)
                } else {
                    dp(32)
                }

                val pill = LinearLayout(context).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    setPadding(dp(16), dp(11), dp(16), dp(11))
                    elevation = dp(6).toFloat()
                    background = GradientDrawable().apply {
                        setColor(pillBg)
                        cornerRadius = dp(22).toFloat()
                        setStroke(dp(1), pillBorder)
                    }
                }

                val iconView = ImageView(context).apply {
                    setImageResource(R.drawable.ic_focus_shield)
                    setColorFilter(accentInk)
                    layoutParams = LinearLayout.LayoutParams(dp(20), dp(20)).apply {
                        marginEnd = dp(12)
                    }
                }

                val textCol = LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                }
                val titleView = TextView(context).apply {
                    text = title
                    setTextColor(inkPrimary)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
                    typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                }
                val subView = TextView(context).apply {
                    text = subtitle
                    setTextColor(inkSecondary)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
                    typeface = Typeface.SANS_SERIF
                }
                textCol.addView(titleView)
                textCol.addView(subView)
                pill.addView(iconView)
                pill.addView(textCol)

                val container = LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER_HORIZONTAL
                    clipToPadding = false
                    setPadding(dp(14), dp(8), dp(14), dp(12))
                    addView(pill, LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT
                    ))
                }

                val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                } else {
                    @Suppress("DEPRECATION")
                    WindowManager.LayoutParams.TYPE_PHONE
                }

                val params = WindowManager.LayoutParams(
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    WindowManager.LayoutParams.WRAP_CONTENT,
                    overlayType,
                    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                        WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE or
                        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                    PixelFormat.TRANSLUCENT
                ).apply {
                    gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
                    y = statusBarPx + dp(6)
                }

                wm.addView(container, params)
                currentBanner = container
                val dismissTask = Runnable { dismissBannerImmediate(context) }
                bannerDismissRunnable = dismissTask
                mainHandler.postDelayed(dismissTask, durationMs)
            } catch (_: Exception) {
                try {
                    Toast.makeText(context.applicationContext, "$title — $subtitle", Toast.LENGTH_SHORT).show()
                } catch (_: Exception) {
                }
            }
        }
    }

    fun dismiss(context: Context) {
        mainHandler.post {
            dismissImmediate(context)
            dismissBannerImmediate(context)
        }
    }

    private fun dismissImmediate(context: Context) {
        val view = currentOverlay ?: return
        currentOverlay = null
        try {
            val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
            wm.removeView(view)
        } catch (_: Exception) {
        }
    }

    private fun dismissBannerImmediate(context: Context) {
        bannerDismissRunnable?.let { mainHandler.removeCallbacks(it) }
        bannerDismissRunnable = null
        val view = currentBanner ?: return
        currentBanner = null
        try {
            val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
            wm.removeView(view)
        } catch (_: Exception) {
        }
    }

    private fun resolveIsDark(context: Context): Boolean {
        return when (BlockerEngine.getThemePreference(context)) {
            "dark" -> true
            "light" -> false
            else -> {
                val nightMode = context.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
                nightMode == Configuration.UI_MODE_NIGHT_YES
            }
        }
    }
}
