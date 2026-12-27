package com.focusbloom.app.nativeblocker

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

/**
 * FocusBloomPackage — Registers AppBlockerModule, UsageTrackerModule, and AppUpdaterModule.
 */
class FocusBloomPackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
        return listOf(
            AppBlockerModule(reactContext),
            UsageTrackerModule(reactContext),
            AppUpdaterModule(reactContext),
            StudentAlarmModule(reactContext)
        )
    }

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
        return emptyList()
    }
}
