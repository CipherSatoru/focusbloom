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
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.WindowManager
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import com.focusbloom.app.R

/**
 * BlockOverlayManager — Full-screen calm native Android blocking overlay.
 *
 * Anti-AI & Zero-Loophole guarantees:
 * - NO "Ignore" button, NO "5 more minutes" button, NO emojis.
 * - Matches Focus Blossom's exact warm linen paper (#F8F4E9) & dark charcoal (#181917)
 *   WCAG AA palette, serif display heading, and custom VectorDrawable botanical shield.
 * - Single action: "Return to Focus" (sends user cleanly back to Home screen).
 */
object BlockOverlayManager {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var currentOverlay: View? = null
    private var lastShownMs: Long = 0L

    fun show(
        context: Context,
        title: String,
        message: String,
        subtitleBadge: String = "Focus Blossom Shield",
        isTamperAlert: Boolean = false,
        onReturnHome: () -> Unit
    ) {
        val now = System.currentTimeMillis()
        if (currentOverlay != null && now - lastShownMs < 600L) return
        lastShownMs = now

        mainHandler.post {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
                    onReturnHome()
                    return@post
                }
                dismissImmediate(context)

                val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
                val isDark = resolveIsDark(context)

                val bgColor = Color.parseColor(if (isDark) "#181917" else "#F8F4E9")
                val cardBg = Color.parseColor(if (isDark) "#222420" else "#FFFFFF")
                val cardBorder = Color.parseColor(if (isDark) "#373B34" else "#DCD2BF")
                val inkPrimary = Color.parseColor(if (isDark) "#EDEAE2" else "#1E211E")
                val inkSecondary = Color.parseColor(if (isDark) "#B5B3AA" else "#555952")
                val badgeBg = Color.parseColor(
                    when {
                        isTamperAlert && isDark -> "#38211E"
                        isTamperAlert -> "#F8E8E5"
                        isDark -> "#1F3327"
                        else -> "#E6EFE9"
                    }
                )
                val badgeInk = Color.parseColor(
                    when {
                        isTamperAlert && isDark -> "#E58879"
                        isTamperAlert -> "#A64234"
                        isDark -> "#74BA91"
                        else -> "#244B36"
                    }
                )
                val btnBg = Color.parseColor(if (isDark) "#2E6346" else "#244B36")
                val btnInk = Color.parseColor("#F8F4E9")

                fun dp(value: Int): Int = TypedValue.applyDimension(
                    TypedValue.COMPLEX_UNIT_DIP,
                    value.toFloat(),
                    context.resources.displayMetrics
                ).toInt()

                val root = LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    gravity = Gravity.CENTER
                    setBackgroundColor(bgColor)
                    setPadding(dp(28), dp(48), dp(28), dp(48))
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
                        cornerRadius = dp(16).toFloat()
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
                    typeface = Typeface.create(Typeface.SERIF, Typeface.BOLD)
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
                    typeface = Typeface.SANS_SERIF
                    setLineSpacing(dp(5).toFloat(), 1f)
                }
                card.addView(msgView, LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
                ).apply { bottomMargin = dp(28) })

                val returnBtn = TextView(context).apply {
                    text = "Return to Focus"
                    setTextColor(btnInk)
                    setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                    typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
                    gravity = Gravity.CENTER
                    setPadding(dp(20), dp(14), dp(20), dp(14))
                    background = GradientDrawable().apply {
                        setColor(btnBg)
                        cornerRadius = dp(10).toFloat()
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

    fun dismiss(context: Context) {
        mainHandler.post { dismissImmediate(context) }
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
