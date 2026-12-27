import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Alert,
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
  CheckIcon,
  ChevronLeftIcon,
  DownloadIcon,
  LockIcon,
  ShieldIcon,
} from '@/components/icons/Icons';
import { useStore } from '@/store';
import {
  clearDeviceOwner,
  disableDnsVpn,
  downloadAndInstallUpdate,
  enableDnsVpn,
  getCurrentAppVersion,
  openAccessibilitySettings,
  openAppInfoSettings,
  openInstallUnknownAppsSettings,
  openNotificationAccessSettings,
  openOverlaySettings,
  openUsageAccessSettings,
  requestBatteryOptimizationExemption,
  requestDeviceAdmin,
  requestPostNotificationsPermission,
  subscribeUpdateProgress,
} from '@/native/FocusNative';
import { ThemeMode, UpdateDownloadProgress } from '@/types';
import { computeShieldLevel, formatBytes } from '@/utils/progression';

const ADB_DEVICE_OWNER_CMD =
  'adb shell dpm set-device-owner com.focusbloom.app/com.focusbloom.app.nativeblocker.FocusBloomDeviceAdmin';

export default function SettingsScreen() {
  const router = useRouter();
  const { colors, theme, themeMode, setThemeMode } = useTheme();

  const permissions = useStore((s) => s.permissions);
  const snapshot = useStore((s) => s.snapshot);
  const updateInfo = useStore((s) => s.updateInfo);
  const refreshPermissions = useStore((s) => s.refreshPermissions);
  const runUpdateCheck = useStore((s) => s.runUpdateCheck);

  const [showAdvancedPcMode, setShowAdvancedPcMode] = useState(false);
  const [appVersion, setAppVersion] = useState('2.0.0');
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<UpdateDownloadProgress | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);

  const shield = useMemo(() => computeShieldLevel(permissions), [permissions]);
  const isLocked = Boolean(
    snapshot.plan?.isLocked && (snapshot.plan?.remainingCommitmentMs ?? 0) > 0
  );

  useEffect(() => {
    refreshPermissions();
    getCurrentAppVersion().then((v) => setAppVersion(v.versionName)).catch(() => {});
    const unsub = subscribeUpdateProgress((p) => setDownloadProgress(p));
    return unsub;
  }, []);

  const handleCopyAdb = async () => {
    await Clipboard.setStringAsync(ADB_DEVICE_OWNER_CMD);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    Alert.alert('Command Copied', 'Paste this into your computer terminal while your phone is connected via USB.');
  };

  const handleRemoveDeviceOwner = () => {
    if (isLocked) {
      Alert.alert(
        'Plan Locked',
        'Computer-Proof Mode can only be removed after your active commitment finishes.'
      );
      return;
    }
    Alert.alert(
      'Remove Computer-Proof Mode?',
      'After removing this, Focus Blossom can be uninstalled normally like any standard app.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            const res = await clearDeviceOwner();
            await refreshPermissions();
            Alert.alert(res.success ? 'Removed' : 'Notice', res.message);
          },
        },
      ]
    );
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      await runUpdateCheck();
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleDownloadAndInstall = async () => {
    setInstallingUpdate(true);
    setUpdateError(null);
    setDownloadProgress({ progress: 0, downloadedBytes: 0, totalBytes: 0, stage: 'downloading' });
    try {
      const res = await downloadAndInstallUpdate();
      if (res.needsInstallPermission) {
        setDownloadProgress(null);
        Alert.alert(
          'Allow Installing Updates',
          'Android needs one quick switch turned on so Focus Blossom can install verified updates directly.',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Open Setting',
              onPress: () => {
                openInstallUnknownAppsSettings();
              },
            },
          ]
        );
      } else if (!res.success) {
        setDownloadProgress(null);
        setUpdateError(res.message);
      }
    } finally {
      setInstallingUpdate(false);
    }
  };

  const renderStepRow = (item: {
    title: string;
    description: string;
    nextHint: string;
    done: boolean;
    onPress: () => void;
    showRestrictedHelper?: boolean;
  }) => (
    <View style={[styles.stepRow, { borderTopColor: colors.border }]}>
      <View style={styles.rowBetween}>
        <View style={styles.rowStart}>
          <View
            style={[
              styles.statusDot,
              {
                backgroundColor: item.done ? colors.successSoft : colors.surfaceAlt,
                borderColor: item.done ? colors.success : colors.borderStrong,
              },
            ]}
          >
            {item.done && <CheckIcon size={13} color={colors.success} />}
          </View>
          <View style={styles.flex1}>
            <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>{item.title}</Text>
            <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 2 }]}>
              {item.description}
            </Text>
          </View>
        </View>
        {item.done ? (
          <Text style={[styles.caption, { color: colors.success, fontWeight: '600' }]}>Active</Text>
        ) : (
          <Button title="Allow" onPress={item.onPress} variant="primary" size="sm" />
        )}
      </View>

      {!item.done && (
        <Text style={[styles.hintText, { color: colors.textMuted }]}>
          Next screen: {item.nextHint}
        </Text>
      )}

      {/* Android 13–15 Sideloaded APK "Restricted Settings" Plain-English Helper */}
      {!item.done && item.showRestrictedHelper && permissions.sdkInt >= 33 && (
        <View style={[styles.restrictedBox, { backgroundColor: colors.ochreSoft, borderColor: colors.ochre }]}>
          <Text style={[styles.caption, { color: colors.ochreText, fontWeight: '600', marginBottom: 4 }]}>
            See a “Restricted setting” message on Android 13–15?
          </Text>
          <Text style={[styles.caption, { color: colors.textSecondary, marginBottom: 8 }]}>
            Because Focus Blossom is installed directly (outside the Play Store), Android locks this switch once for safety. Tap Open App Info below → tap the ⋮ menu at top right (or scroll down on Android 15) → Allow restricted settings, then return here.
          </Text>
          <Button
            title="Open App Info"
            onPress={() => openAppInfoSettings()}
            variant="secondary"
            size="sm"
            style={{ alignSelf: 'flex-start' }}
          />
        </View>
      )}
    </View>
  );

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Header
        title="Shield & Settings"
        subtitle={`Protection level: ${shield.label}`}
        leftAction={
          <TouchableOpacity
            onPress={() => router.back()}
            activeOpacity={0.75}
            style={[styles.backBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
            accessibilityLabel="Back"
          >
            <ChevronLeftIcon size={18} color={colors.textPrimary} />
          </TouchableOpacity>
        }
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Shield Strength Overview */}
        <Card variant={shield.label === 'Setup Needed' ? 'danger' : 'primary'} padding="md" style={styles.gap}>
          <View style={styles.rowBetween}>
            <View style={styles.rowStart}>
              <ShieldIcon
                size={22}
                color={shield.label === 'Setup Needed' ? colors.dangerText : colors.primaryText}
              />
              <View style={styles.flex1}>
                <Text
                  style={[
                    styles.cardTitle,
                    {
                      color: shield.label === 'Setup Needed' ? colors.dangerText : colors.primaryText,
                      fontFamily: theme.typography.heading.fontFamily,
                    },
                  ]}
                >
                  Shield Strength: {shield.label}
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                  Essential {shield.essentialDone}/{shield.essentialTotal} · Extra {shield.extraDone}/{shield.extraTotal}
                  {permissions.deviceOwner ? ' · Computer-Proof active' : ''}
                </Text>
              </View>
            </View>
          </View>
        </Card>

        {/* Stage 1: Essential Shield (3 Steps) */}
        <Card header="Stage 1 — Essential Shield (3 Steps)" padding="md" style={styles.gap}>
          <Text style={[styles.caption, { color: colors.textSecondary, marginBottom: 8 }]}>
            Turn these three on first so Focus Blossom can measure daily minutes and block social apps instantly.
          </Text>
          {renderStepRow({
            title: '1. App Time Tracking',
            description: 'Measures how many minutes you have used each app today (Usage Access).',
            nextHint: 'Find Focus Blossom in the list and turn Allow usage access on.',
            done: permissions.usageAccess,
            onPress: () => openUsageAccessSettings(),
          })}
          {renderStepRow({
            title: '2. Focus Shield',
            description: 'Steps in the second a blocked app, website, or tamper screen opens (Accessibility).',
            nextHint: 'Tap Installed apps → Focus Blossom Shield → Turn on.',
            done: permissions.accessibility,
            onPress: () => openAccessibilitySettings(),
            showRestrictedHelper: true,
          })}
          {renderStepRow({
            title: '3. Lock Screen Overlay',
            description: 'Displays the calm Focus Blossom screen over blocked apps.',
            nextHint: 'Find Focus Blossom and turn Allow display over other apps on.',
            done: permissions.overlay,
            onPress: () => openOverlaySettings(),
          })}
        </Card>

        {/* Stage 2: Extra Protection (Recommended) */}
        <Card header="Stage 2 — Extra Protection" padding="md" style={styles.gap}>
          <Text style={[styles.caption, { color: colors.textSecondary, marginBottom: 8 }]}>
            Recommended for maximum rigor — prevents impulsive uninstalls, silences notifications, and blocks websites at the network layer.
          </Text>
          {renderStepRow({
            title: '4. Uninstall Guard',
            description: 'Blocks deleting Focus Blossom while your plan is locked (Device Admin — never wipes data).',
            nextHint: 'Tap Activate on the Focus Blossom screen.',
            done: permissions.deviceAdmin,
            onPress: () => requestDeviceAdmin(),
          })}
          {renderStepRow({
            title: '5. Notification Silence',
            description: 'Hides tempting notifications from blocked or time-up social apps.',
            nextHint: 'Find Focus Blossom Notification Silence and turn Allow on.',
            done: permissions.notificationAccess,
            onPress: () => openNotificationAccessSettings(),
            showRestrictedHelper: true,
          })}
          {renderStepRow({
            title: !permissions.postNotifications
              ? '6. Stay Active in Background (Part 1 of 2)'
              : '6. Stay Active in Background',
            description: !permissions.postNotifications
              ? 'Allow Focus Blossom notifications first so shield status and wake-up alarms can alert you.'
              : 'Stops Android from putting Focus Blossom timers and wake-up alarms to sleep.',
            nextHint: !permissions.postNotifications
              ? 'Tap Allow on the notifications prompt, then tap Allow once more for battery.'
              : 'Tap Allow unrestricted battery use.',
            done: permissions.batteryOptimizationExempt && permissions.postNotifications,
            onPress: async () => {
              if (!permissions.postNotifications) {
                await requestPostNotificationsPermission();
              } else {
                await requestBatteryOptimizationExemption();
              }
            },
          })}

          {/* Optional Local DNS Domain Shield */}
          <View style={[styles.stepRow, { borderTopColor: colors.border }]}>
            <View style={styles.rowBetween}>
              <View style={styles.flex1}>
                <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                  7. Network Domain Shield (Optional)
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                  Runs 100% locally on your phone to block social websites even in hidden-bar browsers or WebViews — your traffic never leaves your device.
                </Text>
              </View>
              <Button
                title={permissions.vpnRunning ? 'Active' : 'Enable'}
                variant={permissions.vpnRunning ? 'secondary' : 'outline'}
                size="sm"
                onPress={async () => {
                  if (permissions.vpnRunning) {
                    const ok = await disableDnsVpn();
                    if (!ok) {
                      Alert.alert('Locked Shield', 'Network Domain Shield is locked by your active plan.');
                    }
                  } else {
                    await enableDnsVpn();
                  }
                  await refreshPermissions();
                }}
              />
            </View>
          </View>
        </Card>

        {/* Optional Advanced Computer-Proof Mode (Collapsed by Default!) */}
        <Card padding="md" style={styles.gap}>
          <TouchableOpacity
            onPress={() => setShowAdvancedPcMode((v) => !v)}
            activeOpacity={0.75}
            style={styles.rowBetween}
          >
            <View style={styles.rowStart}>
              <LockIcon size={18} color={colors.ochreText} />
              <View style={styles.flex1}>
                <Text
                  style={[
                    styles.cardTitle,
                    { color: colors.textPrimary, fontFamily: theme.typography.heading.fontFamily },
                  ]}
                >
                  Computer-Proof Mode (Advanced)
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary }]}>
                  {permissions.deviceOwner
                    ? 'Active — even USB/ADB, Safe Mode & Work Profiles are locked'
                    : 'Optional 1-time computer setup for power users'}
                </Text>
              </View>
            </View>
            <Text style={[styles.caption, { color: colors.primaryText, fontWeight: '600' }]}>
              {showAdvancedPcMode ? 'Hide' : 'Open'}
            </Text>
          </TouchableOpacity>

          {showAdvancedPcMode && (
            <View style={{ marginTop: 14, gap: 10 }}>
              <Text style={[styles.bodySmall, { color: colors.textSecondary }]}>
                Standard permissions stop in-phone bypasses. If you know how to remove blockers using a computer (ADB), Safe Mode, or Work Profiles / Private Space, Device Owner mode locks all of those at the Android OS level until your monthly plan naturally finishes.
              </Text>

              <View style={[styles.restrictedBox, { backgroundColor: colors.ochreSoft, borderColor: colors.ochre }]}>
                <Text style={[styles.caption, { color: colors.ochreText, fontWeight: '600', marginBottom: 4 }]}>
                  Before you set this up:
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary }]}>
                  Android requires temporarily removing Google/work accounts during the one-time USB command (you can sign right back in immediately afterward). Android will also display a small “Managed by Focus Blossom” label in Settings.
                </Text>
              </View>

              <View style={[styles.codeBox, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
                <Text
                  selectable
                  style={[
                    styles.codeText,
                    { color: colors.textPrimary, fontFamily: theme.typography.mono.fontFamily },
                  ]}
                >
                  {ADB_DEVICE_OWNER_CMD}
                </Text>
              </View>

              <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
                <Button title="Copy Command" onPress={handleCopyAdb} variant="secondary" size="sm" />
                {permissions.deviceOwner && (
                  <Button
                    title={isLocked ? 'Locked Until Plan Ends' : 'Remove Computer-Proof Mode'}
                    onPress={handleRemoveDeviceOwner}
                    variant="outline"
                    size="sm"
                    disabled={isLocked}
                  />
                )}
              </View>
            </View>
          )}
        </Card>

        {/* In-App Self-Updater */}
        <Card
          header="App Updates"
          headerRight={<DownloadIcon size={17} color={colors.primaryText} />}
          padding="md"
          style={styles.gap}
        >
          <Text style={[styles.bodySmall, { color: colors.textSecondary, marginBottom: 10 }]}>
            Installed version: <Text style={{ fontWeight: '600', color: colors.textPrimary }}>v{appVersion}</Text>
          </Text>

          {updateInfo && (
            <View
              style={[
                styles.updateBox,
                {
                  backgroundColor: updateInfo.updateAvailable ? colors.primarySoft : colors.surfaceAlt,
                  borderColor: updateInfo.updateAvailable ? colors.primary : colors.border,
                },
              ]}
            >
              <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                {updateInfo.updateAvailable
                  ? `Focus Blossom v${updateInfo.latestVersion} available${
                      updateInfo.apkSizeBytes ? ` · ${formatBytes(updateInfo.apkSizeBytes)}` : ''
                    }`
                  : updateInfo.statusMessage}
              </Text>
              {updateInfo.updateAvailable && updateInfo.releaseNotes ? (
                <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 6 }]}>
                  What’s new: {updateInfo.releaseNotes}
                </Text>
              ) : null}
              {updateInfo.updateAvailable && updateInfo.hasChecksum && (
                <Text style={[styles.caption, { color: colors.success, fontWeight: '600', marginTop: 6 }]}>
                  Verified release checksum ready
                </Text>
              )}
              {updateInfo.blockedByFreeze && (
                <Text style={[styles.caption, { color: colors.ochreText, marginTop: 6 }]}>
                  Updates are frozen while your current locked plan has Update Freeze enabled.
                </Text>
              )}
            </View>
          )}

          {downloadProgress && (
            <View style={{ marginVertical: 10 }}>
              <Text style={[styles.caption, { color: colors.primaryText, marginBottom: 6 }]}>
                {downloadProgress.stage === 'downloading'
                  ? `Downloading update… ${downloadProgress.progress}%`
                  : downloadProgress.stage === 'verifying'
                    ? 'Verifying signature and checksum…'
                    : 'Opening installer…'}
              </Text>
              <ProgressBar progress={downloadProgress.progress} height={7} color={colors.primary} />
            </View>
          )}

          {updateError && (
            <Text style={[styles.caption, { color: colors.dangerText, marginBottom: 10 }]}>
              {updateError}
            </Text>
          )}

          <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
            <Button
              title={checkingUpdate ? 'Checking…' : 'Check for Updates'}
              onPress={handleCheckUpdate}
              variant="secondary"
              size="sm"
              disabled={checkingUpdate || installingUpdate}
            />
            {updateInfo?.updateAvailable && !updateInfo.blockedByFreeze && (
              <Button
                title={installingUpdate ? 'Preparing…' : 'Download & Install'}
                onPress={handleDownloadAndInstall}
                variant="primary"
                size="sm"
                disabled={installingUpdate}
              />
            )}
          </View>
        </Card>

        {/* Appearance Theme Selector (Synced to Native Block Overlay!) */}
        <Card header="Appearance" padding="md" style={styles.gap}>
          <Text style={[styles.caption, { color: colors.textSecondary, marginBottom: 10 }]}>
            Applies to Focus Blossom and the full-screen blocking overlay.
          </Text>
          <View style={styles.themeRow}>
            {(['system', 'light', 'dark'] as ThemeMode[]).map((mode) => {
              const sel = themeMode === mode;
              return (
                <TouchableOpacity
                  key={mode}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setThemeMode(mode);
                  }}
                  style={[
                    styles.themeBtn,
                    {
                      backgroundColor: sel ? colors.primary : colors.surfaceAlt,
                      borderColor: sel ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: sel ? colors.primaryOnFill : colors.textPrimary,
                      fontSize: 13,
                      fontWeight: '600',
                    }}
                  >
                    {mode.charAt(0).toUpperCase() + mode.slice(1)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </Card>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingBottom: 36 },
  gap: { marginBottom: 14 },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowStart: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  flex1: { flex: 1 },
  cardTitle: { fontSize: 16, lineHeight: 21 },
  bodyMedium: { fontSize: 14, fontWeight: '600' },
  bodySmall: { fontSize: 13, lineHeight: 19 },
  caption: { fontSize: 12, lineHeight: 17 },
  stepRow: {
    borderTopWidth: 1,
    paddingTop: 12,
    marginTop: 12,
    gap: 6,
  },
  statusDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintText: { fontSize: 12, lineHeight: 16, paddingLeft: 34 },
  restrictedBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginTop: 6,
  },
  codeBox: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
  },
  codeText: { fontSize: 11, lineHeight: 16 },
  updateBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
  },
  themeRow: { flexDirection: 'row', gap: 8 },
  themeBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
  },
});
