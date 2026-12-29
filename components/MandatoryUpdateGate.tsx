import React, { useEffect, useState } from 'react';
import {
  Alert,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { DownloadIcon, ShieldIcon } from '@/components/icons/Icons';
import { useStore } from '@/store';
import type { UpdateDownloadProgress } from '@/types';
import {
  downloadAndInstallUpdate,
  openInstallUnknownAppsSettings,
  subscribeUpdateDownloadProgress,
} from '@/native/FocusNative';

/**
 * MandatoryUpdateGate — Unskippable full-screen lockout shown once the installed
 * FocusBloom version has been superseded by a newer release (or rollback) for >= 14 days.
 * Background focus plan protection stays active while the user updates!
 */
export const MandatoryUpdateGate: React.FC = () => {
  const { colors, theme } = useTheme();
  const insets = useSafeAreaInsets();
  const updateExpiry = useStore((s) => s.updateExpiry);
  const updateInfo = useStore((s) => s.updateInfo);
  const ringingAlarm = useStore((s) => s.ringingAlarm);
  const checkUpdates = useStore((s) => s.checkUpdates);
  const refreshUpdateExpiry = useStore((s) => s.refreshUpdateExpiry);

  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [needsInstallPerm, setNeedsInstallPerm] = useState(false);
  const [progress, setProgress] = useState<UpdateDownloadProgress | null>(null);

  const shouldLockOut = Boolean(updateExpiry?.expired && !ringingAlarm?.active);

  useEffect(() => {
    if (!shouldLockOut) return;
    const unsub = subscribeUpdateDownloadProgress((p) => setProgress(p));
    return unsub;
  }, [shouldLockOut]);

  if (!shouldLockOut || !updateExpiry) return null;

  const targetVer = updateInfo?.latestVersion || updateExpiry.targetVersion || 'latest';
  const currentVer = updateInfo?.currentVersion || updateExpiry.currentVersion;
  const isRollback = Boolean(updateInfo?.isRollback || updateExpiry.isRollback);

  const handleDownloadAndInstall = async () => {
    setInstalling(true);
    setStatusError(null);
    setNeedsInstallPerm(false);
    try {
      Haptics.selectionAsync().catch(() => {});
      // Ensure a verified release candidate is loaded before downloading
      const latest = await checkUpdates(false);
      if (!latest || !latest.checked) {
        setStatusError('Connect to the internet to download the latest FocusBloom release.');
        return;
      }
      if (!latest.updateAvailable) {
        await refreshUpdateExpiry();
        return;
      }

      const res = await downloadAndInstallUpdate();
      if (res.needsInstallPermission) {
        setNeedsInstallPerm(true);
        setStatusError('Allow FocusBloom to install updates first, then tap Download & Install again.');
        return;
      }
      if (res.requiresManualRollback) {
        setStatusError(res.message);
        return;
      }
      if (!res.success) {
        setStatusError(res.message || 'Download could not complete. Try again.');
      }
    } finally {
      setInstalling(false);
      setProgress(null);
    }
  };

  const handleCheckAgain = async () => {
    setChecking(true);
    setStatusError(null);
    try {
      await checkUpdates(false);
      await refreshUpdateExpiry();
    } finally {
      setChecking(false);
    }
  };

  const handleAllowInstalls = async () => {
    await openInstallUnknownAppsSettings();
    Alert.alert(
      'Return After Allowing',
      'Turn ON "Allow from this source" for FocusBloom, then come back and tap Download & Install.'
    );
  };

  return (
    <Modal
      visible={shouldLockOut}
      animationType="fade"
      onRequestClose={() => {
        // Intentionally unskippable until updated
      }}
    >
      <View
        style={[
          styles.root,
          {
            backgroundColor: colors.background,
            paddingTop: Math.max(insets.top, 24) + 16,
            paddingBottom: Math.max(insets.bottom, 24) + 16,
          },
        ]}
      >
        <ScrollView
          contentContainerStyle={styles.scrollCenter}
          showsVerticalScrollIndicator={false}
        >
          <View style={[styles.iconWrap, { backgroundColor: colors.dangerSoft }]}>
            <DownloadIcon size={32} color={colors.dangerText} />
          </View>

          <View style={[styles.badge, { backgroundColor: colors.dangerSoft }]}>
            <Text style={[styles.badgeText, { color: colors.dangerText }]}>
              {isRollback ? 'STABLE ROLLBACK REQUIRED' : 'VERSION EXPIRED · 14-DAY LIMIT'}
            </Text>
          </View>

          <Text
            style={[
              styles.title,
              { color: colors.textPrimary, fontFamily: theme.typography.title.fontFamily },
            ]}
          >
            {isRollback ? 'Switch to Stable Release' : 'Update Required to Continue'}
          </Text>

          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            {isRollback
              ? `Version v${currentVer} has been replaced by stable release v${targetVer} for more than 14 days. Install v${targetVer} now to keep using FocusBloom.`
              : `This version (v${currentVer}) is more than 14 days behind v${targetVer} and is no longer active. Download and install the latest release right here to continue.`}
          </Text>

          <Card padding="md" style={styles.versionCard}>
            <View style={styles.versionRow}>
              <View>
                <Text style={[styles.metaLabel, { color: colors.textMuted }]}>INSTALLED</Text>
                <Text style={[styles.metaValue, { color: colors.textPrimary }]}>v{currentVer}</Text>
              </View>
              <Text style={[styles.arrow, { color: colors.textMuted }]}>→</Text>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[styles.metaLabel, { color: colors.primaryText }]}>
                  {isRollback ? 'STABLE TARGET' : 'LATEST RELEASE'}
                </Text>
                <Text style={[styles.metaValue, { color: colors.primaryText }]}>v{targetVer}</Text>
              </View>
            </View>

            {updateInfo?.releaseNotes ? (
              <Text style={[styles.notes, { color: colors.textSecondary }]} numberOfLines={5}>
                {updateInfo.releaseNotes}
              </Text>
            ) : null}
          </Card>

          {progress && (
            <View style={styles.progressWrap}>
              <View style={styles.progressHeader}>
                <Text style={[styles.progressLabel, { color: colors.textSecondary }]}>
                  {progress.stage === 'verifying'
                    ? 'Verifying update security...'
                    : progress.stage === 'installing'
                      ? 'Opening Android installer...'
                      : 'Downloading verified update...'}
                </Text>
                <Text style={[styles.progressLabel, { color: colors.primaryText }]}>
                  {Math.round(progress.progress)}%
                </Text>
              </View>
              <ProgressBar progress={progress.progress / 100} height={8} color={colors.primary} />
            </View>
          )}

          {statusError && (
            <Card variant="subtle" padding="sm" style={styles.errorCard}>
              <Text style={[styles.errorText, { color: colors.dangerText }]}>{statusError}</Text>
            </Card>
          )}

          <Button
            title={
              installing
                ? 'Preparing Verified Update...'
                : isRollback
                  ? `Switch to Stable v${targetVer}`
                  : `Download & Install v${targetVer}`
            }
            size="lg"
            loading={installing}
            onPress={handleDownloadAndInstall}
            fullWidth
            style={{ marginTop: 18 }}
          />

          {needsInstallPerm && (
            <Button
              title="Allow FocusBloom to Install Updates"
              variant="secondary"
              onPress={handleAllowInstalls}
              fullWidth
              style={{ marginTop: 10 }}
            />
          )}

          <Button
            title={checking ? 'Checking...' : 'Check Again'}
            variant="outline"
            loading={checking}
            onPress={handleCheckAgain}
            fullWidth
            style={{ marginTop: 10 }}
          />

          <View style={styles.safeNoteRow}>
            <ShieldIcon size={15} color={colors.textMuted} />
            <Text style={[styles.safeNote, { color: colors.textMuted }]}>
              Your active focus plan, daily limits, and XP remain protected across updates.
            </Text>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: 22,
  },
  scrollCenter: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  iconWrap: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  badge: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    marginBottom: 12,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.6,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: -0.4,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    marginTop: 10,
    marginBottom: 18,
  },
  versionCard: {
    width: '100%',
  },
  versionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  metaLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },
  metaValue: { fontSize: 18, fontWeight: '700', marginTop: 2 },
  arrow: { fontSize: 20, fontWeight: '600' },
  notes: { fontSize: 12, lineHeight: 18, marginTop: 12 },
  progressWrap: { width: '100%', marginTop: 16, gap: 6 },
  progressHeader: { flexDirection: 'row', justifyContent: 'space-between' },
  progressLabel: { fontSize: 12, fontWeight: '600' },
  errorCard: { width: '100%', marginTop: 14 },
  errorText: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
  safeNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 20,
    paddingHorizontal: 8,
  },
  safeNote: { flex: 1, fontSize: 12, lineHeight: 17 },
});
