const fs = require('fs');
const path = require('path');
const {
  withAndroidManifest,
  withDangerousMod,
  withMainApplication,
  withStringsXml,
  withAppBuildGradle,
} = require('@expo/config-plugins');

const NATIVE_PKG = 'com.focusbloom.app.nativeblocker';
const NATIVE_SRC_DIR = path.join(__dirname, 'android');

function copyDirRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function ensureUsesPermission(manifest, name, extraAttrs = {}) {
  manifest['uses-permission'] = manifest['uses-permission'] || [];
  const exists = manifest['uses-permission'].some(
    (item) => item.$ && item.$['android:name'] === name
  );
  if (!exists) {
    manifest['uses-permission'].push({
      $: {
        'android:name': name,
        ...extraAttrs,
      },
    });
  }
}

function upsertByName(list, componentName, entry) {
  const idx = list.findIndex((item) => item.$ && item.$['android:name'] === componentName);
  if (idx >= 0) {
    list[idx] = entry;
  } else {
    list.push(entry);
  }
}

/**
 * FocusBloom Expo Config Plugin
 *
 * Guarantees `npx expo prebuild --platform android --clean` injects:
 * 1. All native Kotlin files under `com.focusbloom.app.nativeblocker`
 * 2. All Android XML resources (`accessibility_service_config.xml`, `device_admin.xml`, `file_paths.xml`, `ic_focus_shield.xml`)
 * 3. String resources for Accessibility Service description
 * 4. Complete Android 12-15 AndroidManifest permissions, `<queries>`, FileProvider, Services, and Receivers
 * 5. `FocusBloomPackage()` registration in `MainApplication.kt`
 * 6. Clean environment-driven release keystore signing in `android/app/build.gradle`
 */
const withFocusBloomNative = (config) => {
  // 1. Copy native Kotlin & XML resources during prebuild
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.platformProjectRoot;
      const mainDir = path.join(projectRoot, 'app', 'src', 'main');
      copyDirRecursive(path.join(NATIVE_SRC_DIR, 'java'), path.join(mainDir, 'java'));
      copyDirRecursive(path.join(NATIVE_SRC_DIR, 'res'), path.join(mainDir, 'res'));
      return modConfig;
    },
  ]);

  // 2. Add strings.xml descriptions for Accessibility Service & Device Admin Receiver
  config = withStringsXml(config, (modConfig) => {
    const resources = modConfig.modResults.resources;
    resources.string = resources.string || [];
    const upsertString = (key, value) => {
      const existing = resources.string.find((s) => s.$ && s.$.name === key);
      if (existing) {
        existing._ = value;
      } else {
        resources.string.push({ $: { name: key }, _: value });
      }
    };
    upsertString(
      'focusbloom_accessibility_description',
      'Allows FocusBloom to step in when a blocked social app or website opens, track daily allowances accurately, and guard your locked commitment against tampering.'
    );
    upsertString(
      'focusbloom_admin_description',
      'Greys out FocusBloom’s Uninstall button while your strict plan is locked so you cannot impulsively delete the app. Other apps remain uninstallable.'
    );
    return modConfig;
  });

  // 3. Configure AndroidManifest.xml (Android 12-15 compliant)
  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    manifest.$ = manifest.$ || {};
    manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';

    // Mandatory permissions (note: BIND_* permissions belong on service/receiver tags, never uses-permission)
    ensureUsesPermission(manifest, 'android.permission.PACKAGE_USAGE_STATS', {
      'tools:ignore': 'ProtectedPermissions',
    });
    ensureUsesPermission(manifest, 'android.permission.SYSTEM_ALERT_WINDOW');
    ensureUsesPermission(manifest, 'android.permission.FOREGROUND_SERVICE');
    ensureUsesPermission(manifest, 'android.permission.FOREGROUND_SERVICE_SPECIAL_USE');
    ensureUsesPermission(manifest, 'android.permission.WAKE_LOCK');
    ensureUsesPermission(manifest, 'android.permission.USE_FULL_SCREEN_INTENT');
    ensureUsesPermission(manifest, 'android.permission.SCHEDULE_EXACT_ALARM');
    ensureUsesPermission(manifest, 'android.permission.USE_EXACT_ALARM');
    ensureUsesPermission(manifest, 'android.permission.RECEIVE_BOOT_COMPLETED');
    ensureUsesPermission(manifest, 'android.permission.POST_NOTIFICATIONS');
    ensureUsesPermission(manifest, 'android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS');
    ensureUsesPermission(manifest, 'android.permission.REQUEST_INSTALL_PACKAGES');
    ensureUsesPermission(manifest, 'android.permission.QUERY_ALL_PACKAGES', {
      'tools:ignore': 'QueryAllPackagesPermission',
    });
    ensureUsesPermission(manifest, 'android.permission.INTERNET');
    ensureUsesPermission(manifest, 'android.permission.ACCESS_NETWORK_STATE');
    ensureUsesPermission(manifest, 'android.permission.VIBRATE');

    // <queries> for installed launcher apps & dynamic browser enumeration
    manifest.queries = manifest.queries || [];
    if (manifest.queries.length === 0) {
      manifest.queries.push({ intent: [] });
    }
    const queryIntents = (manifest.queries[0].intent = manifest.queries[0].intent || []);
    const hasLauncherQuery = queryIntents.some((intent) =>
      (intent.action || []).some((a) => a.$ && a.$['android:name'] === 'android.intent.action.MAIN') &&
      (intent.category || []).some((c) => c.$ && c.$['android:name'] === 'android.intent.category.LAUNCHER')
    );
    if (!hasLauncherQuery) {
      queryIntents.push({
        action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
        category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
      });
    }
    const hasHttpsViewQuery = queryIntents.some((intent) =>
      (intent.action || []).some((a) => a.$ && a.$['android:name'] === 'android.intent.action.VIEW') &&
      (intent.data || []).some((d) => d.$ && d.$['android:scheme'] === 'https')
    );
    if (!hasHttpsViewQuery) {
      queryIntents.push({
        action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
        category: [{ $: { 'android:name': 'android.intent.category.BROWSABLE' } }],
        data: [{ $: { 'android:scheme': 'https' } }],
      });
    }

    const app = manifest.application[0];
    app.service = app.service || [];
    app.receiver = app.receiver || [];
    app.provider = app.provider || [];

    // Accessibility Service (exported=true required on Android 12+ with system BIND_ACCESSIBILITY_SERVICE guard)
    upsertByName(app.service, `${NATIVE_PKG}.AppBlockerService`, {
      $: {
        'android:name': `${NATIVE_PKG}.AppBlockerService`,
        'android:label': 'FocusBloom Shield',
        'android:permission': 'android.permission.BIND_ACCESSIBILITY_SERVICE',
        'android:exported': 'true',
      },
      'intent-filter': [
        {
          action: [{ $: { 'android:name': 'android.accessibilityservice.AccessibilityService' } }],
        },
      ],
      'meta-data': [
        {
          $: {
            'android:name': 'android.accessibilityservice',
            'android:resource': '@xml/accessibility_service_config',
          },
        },
      ],
    });

    // Protection Watchdog Foreground Service (Direct Boot + Android 14+ specialUse)
    upsertByName(app.service, `${NATIVE_PKG}.ProtectionWatchdogService`, {
      $: {
        'android:name': `${NATIVE_PKG}.ProtectionWatchdogService`,
        'android:exported': 'false',
        'android:directBootAware': 'true',
        'android:foregroundServiceType': 'specialUse',
      },
      property: [
        {
          $: {
            'android:name': 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE',
            'android:value': 'Enforces user-configured digital wellbeing social media limits and commitment locks.',
          },
        },
      ],
    });

    // Local DNS-Only VPN Service (optional lockable Network Domain Shield)
    upsertByName(app.service, `${NATIVE_PKG}.FocusDnsVpnService`, {
      $: {
        'android:name': `${NATIVE_PKG}.FocusDnsVpnService`,
        'android:label': 'FocusBloom Domain Shield',
        'android:permission': 'android.permission.BIND_VPN_SERVICE',
        'android:exported': 'false',
        'android:foregroundServiceType': 'specialUse',
      },
      'intent-filter': [
        {
          action: [{ $: { 'android:name': 'android.net.VpnService' } }],
        },
      ],
      property: [
        {
          $: {
            'android:name': 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE',
            'android:value': 'On-device local DNS filter blocking user-selected distracting social media websites.',
          },
        },
      ],
    });

    // Notification Listener Service (exported=true required on Android 12+ with BIND_NOTIFICATION_LISTENER_SERVICE)
    upsertByName(app.service, `${NATIVE_PKG}.FocusBloomNotificationListener`, {
      $: {
        'android:name': `${NATIVE_PKG}.FocusBloomNotificationListener`,
        'android:label': 'FocusBloom Notification Silence',
        'android:permission': 'android.permission.BIND_NOTIFICATION_LISTENER_SERVICE',
        'android:exported': 'true',
      },
      'intent-filter': [
        {
          action: [{ $: { 'android:name': 'android.service.notification.NotificationListenerService' } }],
        },
      ],
    });

    // Device Admin / Device Owner Receiver (greys out Uninstall button like FamiSafe when active)
    upsertByName(app.receiver, `${NATIVE_PKG}.FocusBloomDeviceAdmin`, {
      $: {
        'android:name': `${NATIVE_PKG}.FocusBloomDeviceAdmin`,
        'android:label': 'FocusBloom Uninstall Guard',
        'android:description': '@string/focusbloom_admin_description',
        'android:permission': 'android.permission.BIND_DEVICE_ADMIN',
        'android:exported': 'true',
      },
      'meta-data': [
        {
          $: {
            'android:name': 'android.app.device_admin',
            'android:resource': '@xml/device_admin',
          },
        },
      ],
      'intent-filter': [
        {
          action: [
            { $: { 'android:name': 'android.app.action.DEVICE_ADMIN_ENABLED' } },
            { $: { 'android:name': 'android.app.action.DEVICE_ADMIN_DISABLE_REQUESTED' } },
            { $: { 'android:name': 'android.app.action.DEVICE_ADMIN_DISABLED' } },
          ],
        },
      ],
    });

    // Boot, Unlock, Package Replace, Time/Timezone & Watchdog Receiver (Direct Boot Aware)
    upsertByName(app.receiver, `${NATIVE_PKG}.FocusBloomBootReceiver`, {
      $: {
        'android:name': `${NATIVE_PKG}.FocusBloomBootReceiver`,
        'android:enabled': 'true',
        'android:exported': 'true',
        'android:directBootAware': 'true',
      },
      'intent-filter': [
        {
          action: [
            { $: { 'android:name': 'android.intent.action.LOCKED_BOOT_COMPLETED' } },
            { $: { 'android:name': 'android.intent.action.BOOT_COMPLETED' } },
            { $: { 'android:name': 'android.intent.action.USER_UNLOCKED' } },
            { $: { 'android:name': 'android.intent.action.MY_PACKAGE_REPLACED' } },
            { $: { 'android:name': 'android.intent.action.TIME_SET' } },
            { $: { 'android:name': 'android.intent.action.TIMEZONE_CHANGED' } },
            { $: { 'android:name': 'android.intent.action.QUICKBOOT_POWERON' } },
            { $: { 'android:name': 'com.htc.intent.action.QUICKBOOT_POWERON' } },
          ],
        },
        {
          action: [
            { $: { 'android:name': 'android.intent.action.PACKAGE_ADDED' } },
            { $: { 'android:name': 'android.intent.action.PACKAGE_REMOVED' } },
            { $: { 'android:name': 'android.intent.action.PACKAGE_FULLY_REMOVED' } },
            { $: { 'android:name': 'android.intent.action.PACKAGE_REPLACED' } },
          ],
          data: [{ $: { 'android:scheme': 'package' } }],
        },
      ],
    });

    // Unstoppable Student Alarm Ringing Service (Direct Boot + Android 15 BOOT_COMPLETED-safe specialUse FGS)
    upsertByName(app.service, `${NATIVE_PKG}.AlarmRingingService`, {
      $: {
        'android:name': `${NATIVE_PKG}.AlarmRingingService`,
        'android:exported': 'false',
        'android:directBootAware': 'true',
        'android:foregroundServiceType': 'specialUse',
      },
      property: [
        {
          $: {
            'android:name': 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE',
            'android:value': 'Plays user-scheduled student wake-up alarms and study check-in reminders until mission dismissal.',
          },
        },
      ],
    });

    // Background Resilient APK Update Download Service (continues across app close / tab switches)
    upsertByName(app.service, `${NATIVE_PKG}.UpdateDownloadService`, {
      $: {
        'android:name': `${NATIVE_PKG}.UpdateDownloadService`,
        'android:exported': 'false',
        'android:foregroundServiceType': 'specialUse',
      },
      property: [
        {
          $: {
            'android:name': 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE',
            'android:value': 'Downloads and cryptographically verifies FocusBloom self-update APKs reliably in the background.',
          },
        },
      ],
    });

    // Scheduled Wake-Up Alarm Receiver (Direct Boot Aware)
    upsertByName(app.receiver, `${NATIVE_PKG}.AlarmReceiver`, {
      $: {
        'android:name': `${NATIVE_PKG}.AlarmReceiver`,
        'android:exported': 'false',
        'android:directBootAware': 'true',
      },
    });

    // Enable MainActivity to wake screen & show over lockscreen for ringing wake-up alarms
    app.activity = app.activity || [];
    const mainAct = app.activity.find(
      (a) => a.$ && (a.$['android:name'] === '.MainActivity' || a.$['android:name']?.endsWith('.MainActivity'))
    );
    if (mainAct && mainAct.$) {
      mainAct.$['android:showWhenLocked'] = 'true';
      mainAct.$['android:turnScreenOn'] = 'true';
    }

    // Explicit BroadcastReceiver for PackageInstaller commits (API 34+ safe)
    upsertByName(app.receiver, `${NATIVE_PKG}.UpdateInstallReceiver`, {
      $: {
        'android:name': `${NATIVE_PKG}.UpdateInstallReceiver`,
        'android:exported': 'false',
      },
    });

    // FileProvider for in-app APK self-updater
    upsertByName(app.provider, 'androidx.core.content.FileProvider', {
      $: {
        'android:name': 'androidx.core.content.FileProvider',
        'android:authorities': '${applicationId}.fileprovider',
        'android:exported': 'false',
        'android:grantUriPermissions': 'true',
      },
      'meta-data': [
        {
          $: {
            'android:name': 'android.support.FILE_PROVIDER_PATHS',
            'android:resource': '@xml/file_paths',
          },
        },
      ],
    });

    return modConfig;
  });

  // 4. Register FocusBloomPackage() in MainApplication.kt (fail loudly if injection doesn't match)
  config = withMainApplication(config, (modConfig) => {
    let src = modConfig.modResults.contents;
    const importLine = `import ${NATIVE_PKG}.FocusBloomPackage`;
    if (!src.includes(importLine)) {
      src = src.replace(
        /^(package\s+[^\n]+\n)/m,
        `$1\n${importLine}\n`
      );
    }
    if (!src.includes('FocusBloomPackage()')) {
      if (src.includes('val packages = PackageList(this).packages')) {
        src = src.replace(
          'val packages = PackageList(this).packages',
          'val packages = PackageList(this).packages\n            packages.add(FocusBloomPackage())'
        );
      } else {
        src = src.replace(
          /(PackageList\(this\)\.packages\.apply\s*\{)/,
          `$1\n              add(FocusBloomPackage())`
        );
      }
    }
    if (!src.includes('FocusBloomPackage()')) {
      throw new Error('focusbloom-native config plugin failed to inject FocusBloomPackage() into MainApplication.kt');
    }
    modConfig.modResults.contents = src;
    return modConfig;
  });

  // 5. Clean environment-driven release signing in android/app/build.gradle (no sed hacks)
  config = withAppBuildGradle(config, (modConfig) => {
    let gradle = modConfig.modResults.contents;
    if (!gradle.includes('FOCUSBLOOM_KEYSTORE_PATH')) {
      const releaseSigningBlock = `
        release {
            def ksPath = System.getenv("FOCUSBLOOM_KEYSTORE_PATH") ?: findProperty("FOCUSBLOOM_KEYSTORE_PATH")
            def ksPass = System.getenv("FOCUSBLOOM_KEYSTORE_PASSWORD") ?: findProperty("FOCUSBLOOM_KEYSTORE_PASSWORD")
            def kAlias = System.getenv("FOCUSBLOOM_KEY_ALIAS") ?: findProperty("FOCUSBLOOM_KEY_ALIAS")
            def kPass = System.getenv("FOCUSBLOOM_KEY_PASSWORD") ?: findProperty("FOCUSBLOOM_KEY_PASSWORD")
            if (ksPath != null && ksPass != null && kAlias != null && kPass != null && file(ksPath).exists()) {
                storeFile file(ksPath)
                storePassword ksPass
                keyAlias kAlias
                keyPassword kPass
            } else {
                storeFile file('debug.keystore')
                storePassword 'android'
                keyAlias 'androiddebugkey'
                keyPassword 'android'
            }
        }`;

      gradle = gradle.replace(
        /(signingConfigs\s*\{[\s\S]*?debug\s*\{[\s\S]*?\})/,
        `$1${releaseSigningBlock}`
      );
      gradle = gradle.replace(
        /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?signingConfig\s+)signingConfigs\.debug/,
        `$1signingConfigs.release`
      );
    }
    modConfig.modResults.contents = gradle;
    return modConfig;
  });

  return config;
};

module.exports = withFocusBloomNative;
