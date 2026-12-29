import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Alert,
  Switch,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { Header } from '@/components/Header';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/ProgressBar';
import {
  ShieldIcon,
  CheckIcon,
  DownloadIcon,
  GlobeIcon,
  ChevronDownIcon,
  LockIcon,
} from '@/components/icons/Icons';
import { useStore } from '@/store';
import type { UpdateDownloadProgress } from '@/types';
import {
  clearDeviceOwner,
  deactivateDeviceAdmin,
  disableDnsVpn,
  downloadAndInstallUpdate,
  enableDnsVpn,
  getCurrentAppVersion,
  openAccessibilitySettings,
  openAppInfoSettings,
  openDeviceAdminSettings,
  openExactAlarmSettings,
  openInstallUnknownAppsSettings,
  openNotificationAccessSettings,
  openOverlaySettings,
  openUsageAccessSettings,
  requestBatteryOptimizationExemption,
  requestDeviceAdmin,
  requestPostNotificationsPermission,
  setAutoUpdateEnabled,
  setOnlineSocialSyncEnabled,
  subscribeUpdateDownloadProgress,
  syncOnlineSocialDomains,
  triggerAutoUpdateCheckAndInstall,
} from '@/native/FocusNative';
import { computeShieldLevel } from '@/utils/progression';

const ADB_COMMAND =
  'adb shell dpm set-device-owner com.focusbloom.app/com.focusbloom.app.nativeblocker.FocusBloomDeviceAdmin';

export default function SettingsScreen() {
  const { colors, theme } = useTheme();
  const router = useRouter();
  const permissions = useStore((s) => s.permissions);
  const canScheduleExactAlarms = useStore((s) => s.canScheduleExactAlarms);
  const snapshot = useStore((s) => s.snapshot);
  const updateInfo = useStore((s) => s.updateInfo);
  const autoUpdateStatus = useStore((s) => s.autoUpdateStatus);
  const refreshPermissions = useStore((s) => s.refreshPermissions);
  const checkUpdates = useStore((s) => s.checkUpdates);
  const hydrateFromNative = useStore((s) => s.hydrateFromNative);
  const setGuideModalOpen = useStore((s) => s.setGuideModalOpen);

  const [versionText, setVersionText] = useState('2.2.1');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<UpdateDownloadProgress | null>(null);
  const [syncingDomains, setSyncingDomains] = useState(false);
  const [showExtraShields, setShowExtraShields] = useState(false);
  const [showComputerProof, setShowComputerProof] = useState(false);

  const shield = computeShieldLevel(permissions);
  const isLocked = Boolean(snapshot.plan?.isLocked && snapshot.plan.remainingCommitmentMs > 0);

  useEffect(() => {
    getCurrentAppVersion().then((v) => setVersionText(v.versionName)).catch(() => {});
    const unsub = subscribeUpdateDownloadProgress((p) => setDownloadProgress(p));
    return unsub;
  }, []);

  const handleRequestDeviceAdmin = async () => {
    const active = await requestDeviceAdmin();
    await refreshPermissions();
    if (!active) {
      Alert.alert(
        'Grey Out Uninstall Button',
        'To disable Android’s Uninstall button for FocusBloom while locked, tap "Activate this device admin app". If your phone did not open the prompt, tap "Open Device Admin Settings" below and enable FocusBloom Uninstall Guard.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Open Device Admin Settings',
            onPress: async () => {
              await openDeviceAdminSettings();
              await refreshPermissions();
            },
          },
        ]
      );
    }
  };

  const handleDeactivateDeviceAdmin = async () => {
    const res = await deactivateDeviceAdmin();
    await refreshPermissions();
    Alert.alert(res.success ? 'Uninstall Guard Off' : 'Locked Plan', res.message);
  };

  const handleToggleAutoUpdate = async (enabled: boolean) => {
    await setAutoUpdateEnabled(enabled);
    await hydrateFromNative();
  };

  const handleInstallReadyOrDownload = async () => {
    setInstallingUpdate(true);
    setDownloadProgress(null);
    try {
      if (autoUpdateStatus.hasReadyApk) {
        const autoRes = await triggerAutoUpdateCheckAndInstall();
        if (autoRes.needsInstallPermission) {
          Alert.alert(
            'Allow App Installs',
            'Enable "Allow from this source" for FocusBloom, then tap Install again.',
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Open Settings', onPress: () => openInstallUnknownAppsSettings() },
            ]
          );
          return;
        }
        if (autoRes.prompted) return;
      }

      const res = await downloadAndInstallUpdate();
      if (res.needsInstallPermission) {
        Alert.alert(
          'Allow App Installs',
          res.message,
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open Settings', onPress: () => openInstallUnknownAppsSettings() },
          ]
        );
      } else if (!res.success) {
        Alert.alert('Update Notice', res.message);
      }
    } finally {
      setInstallingUpdate(false);
    }
  };

  const handleSyncDomains = async () => {
    setSyncingDomains(true);
    try {
      const res = await syncOnlineSocialDomains();
      await hydrateFromNative();
      Alert.alert(res.success ? 'Social Blocklist Updated' : 'Sync Notice', res.message);
    } finally {
      setSyncingDomains(false);
    }
  };

  const handleCopyAdb = async () => {
    await Clipboard.setStringAsync(ADB_COMMAND);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    Alert.alert('Command Copied', 'Paste into your computer terminal while USB debugging is connected.');
  };

  const renderPermRow = (
    title: string,
    description: string,
    active: boolean,
    onPress: () => void,
    actionLabel?: string
  ) => (
    <View style={styles.permRow}>
      <View
        style={[
          styles.statusCircle,
          { backgroundColor: active ? colors.successSoft : colors.surfaceAlt },
        ]}
      >
        {active ? (
          <CheckIcon size={14} color={colors.successText} />
        ) : (
          <LockIcon size={13} color={colors.textMuted} />
        )}
      </View>
      <View style={{ flex: 1, marginRight: 8 }}>
        <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>{title}</Text>
        <Text style={[styles.caption, { color: colors.textSecondary }]}>{description}</Text>
      </View>
      <Button
        title={actionLabel || (active ? 'Active' : 'Allow')}
        size="sm"
        variant={active ? 'secondary' : 'primary'}
        onPress={onPress}
      />
    </View>
  );

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Header
        title="Protection & System"
        subtitle={`${shield.label} · v${versionText}`}
        showBack
        onBack={() => router.back()}
        menuItems={[
          {
            id: 'restricted-guide',
            label: 'Allow Restricted Settings Guide',
            subtitle: 'Step-by-step for Android, Samsung & Xiaomi',
            onPress: () => useStore.getState().setRestrictedGuideOpen(true),
          },
          {
            id: 'guide',
            label: 'Replay App Guide',
            onPress: () => setGuideModalOpen(true),
          },
          {
            id: 'app-info',
            label: 'Open Android App Info',
            subtitle: 'Jump straight to FocusBloom system page',
            onPress: () => openAppInfoSettings(),
          },
        ]}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        {/* Core Shields */}
        <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>CORE SHIELDS (4)</Text>
        <Card padding="md" style={styles.gap}>
          {renderPermRow(
            'Focus Shield (Accessibility)',
            permissions.accessibilityNeedsRebind
              ? 'Paused by Android after stopping the app. Tap Re-enable, then toggle FocusBloom Shield OFF and ON once.'
              : 'Detects blocked apps and social URLs cleanly without breaking Chrome.',
            permissions.accessibility,
            async () => {
              await openAccessibilitySettings();
              await refreshPermissions();
            },
            permissions.accessibilityNeedsRebind ? 'Re-enable' : undefined
          )}
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          {renderPermRow(
            'Usage Access',
            'Tracks exact daily minutes and powers Background Shield even if Accessibility is paused.',
            permissions.usageAccess,
            async () => {
              await openUsageAccessSettings();
              await refreshPermissions();
            }
          )}
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          {renderPermRow(
            'Display Over Other Apps',
            'Shows the calm FocusBloom pause overlay when time is up.',
            permissions.overlay,
            async () => {
              await openOverlaySettings();
              await refreshPermissions();
            }
          )}
          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          {renderPermRow(
            'Uninstall Guard (Device Admin)',
            'Greys out FocusBloom’s Uninstall button in Android Settings while locked. Other apps stay uninstallable.',
            permissions.deviceAdmin,
            permissions.deviceAdmin ? handleDeactivateDeviceAdmin : handleRequestDeviceAdmin,
            permissions.deviceAdmin ? (isLocked ? 'Locked' : 'Turn Off') : 'Activate'
          )}

          {(!permissions.accessibility || !permissions.notificationAccess) && (
            <TouchableOpacity
              onPress={() => useStore.getState().setRestrictedGuideOpen(true)}
              style={[styles.restrictedBox, { backgroundColor: colors.warningSoft }]}
            >
              <Text style={[styles.bodyMedium, { color: colors.warningText }]}>
                Accessibility or Notifications greyed out?
              </Text>
              <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                Tap here for the step-by-step “Allow Restricted Settings” guide (Android / Tecno / Samsung / Xiaomi) with direct App Info shortcuts.
              </Text>
            </TouchableOpacity>
          )}
        </Card>

        {/* Online Social Media Domain List */}
        <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>ONLINE DOMAIN BLOCKLIST</Text>
        <Card padding="md" style={styles.gap}>
          <View style={[styles.rowBetween, { marginBottom: 10 }]}>
            <View style={[styles.rowStart, { flex: 1, marginRight: 10 }]}>
              <GlobeIcon size={18} color={colors.primaryText} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                  Auto-sync social media domains
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary }]}>
                  {snapshot.onlineDomainCount > 0
                    ? `${snapshot.onlineDomainCount.toLocaleString()} domains cached from ${snapshot.onlineDomainSourceName}`
                    : 'Free daily social-only list (Wikipedia, Scholar, Docs, .edu always allowed)'}
                </Text>
              </View>
            </View>
            <Switch
              value={snapshot.onlineDomainSyncEnabled}
              onValueChange={async (v) => {
                await setOnlineSocialSyncEnabled(v);
                await hydrateFromNative();
              }}
              trackColor={{ false: colors.borderStrong, true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>
          <Button
            title={syncingDomains ? 'Syncing...' : 'Sync Domain List Now'}
            variant="secondary"
            size="sm"
            loading={syncingDomains}
            onPress={handleSyncDomains}
            fullWidth
          />
        </Card>

        {/* Automatic In-App Self-Updater */}
        <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>AUTOMATIC APP UPDATES</Text>
        <Card padding="md" style={styles.gap}>
          <View style={[styles.rowBetween, { marginBottom: 10 }]}>
            <View style={[styles.rowStart, { flex: 1, marginRight: 10 }]}>
              <DownloadIcon size={18} color={colors.primaryText} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                  Auto-download & install new releases
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary }]}>
                  Current: v{versionText}. Every update is verified automatically for authenticity in the background.
                </Text>
              </View>
            </View>
            <Switch
              value={autoUpdateStatus.autoUpdateEnabled}
              onValueChange={handleToggleAutoUpdate}
              trackColor={{ false: colors.borderStrong, true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>

          {downloadProgress && installingUpdate && (
            <View style={{ marginBottom: 12 }}>
              <ProgressBar progress={downloadProgress.progress / 100} height={7} />
              <Text style={[styles.caption, { color: colors.textMuted, marginTop: 4 }]}>
                {downloadProgress.stage} · {downloadProgress.progress}%
              </Text>
            </View>
          )}

          <View style={styles.rowStart}>
            <Button
              title={checkingUpdate ? 'Checking...' : 'Check Now'}
              variant="outline"
              size="sm"
              loading={checkingUpdate}
              onPress={async () => {
                setCheckingUpdate(true);
                try {
                  const res = await checkUpdates(false);
                  if (res && !res.updateAvailable) {
                    Alert.alert('Up to Date', res.statusMessage);
                  }
                } finally {
                  setCheckingUpdate(false);
                }
              }}
              style={{ flex: 1 }}
            />
            {(autoUpdateStatus.hasReadyApk || updateInfo?.updateAvailable) && (
              <Button
                title={
                  autoUpdateStatus.hasReadyApk
                    ? `Install v${autoUpdateStatus.readyVersionName}`
                    : `Download v${updateInfo?.latestVersion}`
                }
                size="sm"
                loading={installingUpdate}
                onPress={handleInstallReadyOrDownload}
                style={{ flex: 1.3 }}
              />
            )}
          </View>
        </Card>

        {/* Collapsible Extra Shields */}
        <TouchableOpacity
          onPress={() => setShowExtraShields((v) => !v)}
          activeOpacity={0.75}
          style={[styles.accordionHeader, { backgroundColor: colors.surface }]}
        >
          <ShieldIcon size={18} color={colors.textSecondary} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
              Extra Shields & Alarms Reliability
            </Text>
            <Text style={[styles.caption, { color: colors.textMuted }]}>
              Notification silence, website shield, battery & exact alarms
            </Text>
          </View>
          <View style={{ transform: [{ rotate: showExtraShields ? '180deg' : '0deg' }] }}>
            <ChevronDownIcon size={18} color={colors.textMuted} />
          </View>
        </TouchableOpacity>

        {showExtraShields && (
          <Card padding="md" style={styles.accordionBody}>
            {renderPermRow(
              'Silence Blocked Notifications',
              'Hides notifications from blocked social apps.',
              permissions.notificationAccess,
              async () => {
                await openNotificationAccessSettings();
                await refreshPermissions();
              }
            )}
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            {renderPermRow(
              'On-Device Website Shield',
              'Filters blocked social domains locally (study websites stay untouched).',
              permissions.vpnRunning,
              async () => {
                if (permissions.vpnRunning) await disableDnsVpn();
                else await enableDnsVpn();
                await refreshPermissions();
              },
              permissions.vpnRunning ? 'Running' : 'Enable'
            )}
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            {renderPermRow(
              'Battery Unrestricted & Alerts',
              'Keeps focus timers and wake-up alarms reliable in background.',
              permissions.batteryOptimizationExempt && permissions.postNotifications,
              async () => {
                if (!permissions.postNotifications) {
                  await requestPostNotificationsPermission();
                } else {
                  await requestBatteryOptimizationExemption();
                }
                await refreshPermissions();
              }
            )}
            <View style={[styles.divider, { backgroundColor: colors.border }]} />
            {renderPermRow(
              'Exact Wake-Up Alarms',
              'Allows alarms to ring on time even when your phone is asleep.',
              canScheduleExactAlarms,
              async () => {
                await openExactAlarmSettings();
                await refreshPermissions();
              }
            )}
          </Card>
        )}

        {/* Collapsible Computer-Proof Mode (Optional · Advanced) */}
        <TouchableOpacity
          onPress={() => setShowComputerProof((v) => !v)}
          activeOpacity={0.75}
          style={[styles.accordionHeader, { backgroundColor: colors.surface }]}
        >
          <LockIcon size={18} color={colors.textSecondary} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
              Computer-Proof Mode (Optional · Advanced)
            </Text>
            <Text style={[styles.caption, { color: colors.textMuted }]}>
              {permissions.deviceOwner
                ? 'Active · Computer-proof lock & silent auto-updates enabled'
                : 'Optional one-time computer setup for maximum strictness'}
            </Text>
          </View>
          <View style={{ transform: [{ rotate: showComputerProof ? '180deg' : '0deg' }] }}>
            <ChevronDownIcon size={18} color={colors.textMuted} />
          </View>
        </TouchableOpacity>

        {showComputerProof && (
          <Card padding="md" style={styles.accordionBody}>
            <Text style={[styles.caption, { color: colors.textSecondary, marginBottom: 10 }]}>
              Blocks computer uninstall, Safe Mode, and extra user profiles while a plan is locked, and lets verified FocusBloom updates install silently with zero taps.
            </Text>
            <View style={[styles.codeBox, { backgroundColor: colors.surfaceAlt }]}>
              <Text
                style={[
                  styles.codeText,
                  { color: colors.textPrimary, fontFamily: theme.typography.mono.fontFamily },
                ]}
                selectable
              >
                {ADB_COMMAND}
              </Text>
            </View>
            <View style={[styles.rowStart, { marginTop: 10 }]}>
              <Button title="Copy ADB Command" size="sm" variant="secondary" onPress={handleCopyAdb} style={{ flex: 1 }} />
              {permissions.deviceOwner && (
                <Button
                  title="Remove Mode"
                  size="sm"
                  variant="danger"
                  onPress={async () => {
                    const res = await clearDeviceOwner();
                    await refreshPermissions();
                    Alert.alert(res.success ? 'Removed' : 'Locked', res.message);
                  }}
                />
              )}
            </View>
          </Card>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 40 },
  gap: { marginBottom: 14 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 8,
    marginLeft: 4,
    marginTop: 4,
  },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowStart: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  permRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  statusCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyMedium: { fontSize: 14, fontWeight: '600' },
  caption: { fontSize: 12, lineHeight: 17, marginTop: 1 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 4 },
  restrictedBox: { marginTop: 10, padding: 12, borderRadius: 14 },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 15,
    borderRadius: 20,
    marginBottom: 10,
  },
  accordionBody: { marginBottom: 12, marginTop: -4 },
  codeBox: { padding: 12, borderRadius: 12 },
  codeText: { fontSize: 11, lineHeight: 16 },
});
