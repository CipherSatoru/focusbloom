package com.focusbloom.app.nativeblocker

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.util.Log

/**
 * UpdateInstallReceiver — Explicit BroadcastReceiver for PackageInstaller.Session.commit()
 * results (compliant with Android 14+ explicit PendingIntent requirements).
 */
class UpdateInstallReceiver : BroadcastReceiver() {

    companion object {
        const val ACTION_INSTALL_RESULT = "com.focusbloom.app.ACTION_UPDATE_INSTALL_RESULT"
        private const val TAG = "FocusBlossomUpdateRx"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""
        when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirmIntent = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(Intent.EXTRA_INTENT)
                }
                if (confirmIntent != null) {
                    confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    context.startActivity(confirmIntent)
                }
            }
            PackageInstaller.STATUS_SUCCESS -> {
                BlockerEngine.revokeSelfUpdateWindow(context)
                Log.i(TAG, "Focus Blossom update installed successfully.")
            }
            else -> {
                BlockerEngine.revokeSelfUpdateWindow(context)
                Log.w(TAG, "Focus Blossom update status=$status msg=$message")
            }
        }
    }
}
