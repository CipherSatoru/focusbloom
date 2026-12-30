import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  AppStateStatus,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/ProgressBar';
import {
  BellIcon,
  CheckIcon,
  HelpCircleIcon,
  LockIcon,
  ShieldIcon,
  XIcon,
} from '@/components/icons/Icons';
import { hasAllCoreProtections, useStore } from '@/store';
import {
  openAccessibilitySettings,
  openAppInfoSettings,
  openDeviceAdminSettings,
  openOverlaySettings,
  openUsageAccessSettings,
  requestBatteryOptimizationExemption,
  requestDeviceAdmin,
  requestPostNotificationsPermission,
} from '@/native/FocusNative';

interface WizardStep {
  id: 'notifications' | 'battery' | 'deviceAdmin' | 'usage' | 'overlay' | 'accessibility';
  title: string;
  shortLabel: string;
  why: string;
  nextScreenTip: string;
  buttonLabel: string;
  done: boolean;
  required: boolean;
  onAction: () => Promise<void>;
}

export const SetupWizardModal: React.FC = () => {
  const { colors, theme } = useTheme();
  const insets = useSafeAreaInsets();
  const setupWizardOpen = useStore((s) => s.setupWizardOpen);
  const ringingAlarm = useStore((s) => s.ringingAlarm);
  const visible = setupWizardOpen && !ringingAlarm?.active;
  const reason = useStore((s) => s.setupWizardReason);
  const closeSetupWizard = useStore((s) => s.closeSetupWizard);
  const permissions = useStore((s) => s.permissions);
  const refreshPermissions = useStore((s) => s.refreshPermissions);

  const [busy, setBusy] = useState(false);
  const [showRestrictedHelp, setShowRestrictedHelp] = useState(false);
  const [adminFallbackHint, setAdminFallbackHint] = useState(false);
  const [notifDeniedOnce, setNotifDeniedOnce] = useState(false);
  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  const setRestrictedGuideOpen = useStore((s) => s.setRestrictedGuideOpen);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);
  const prevDoneCountRef = useRef<number>(-1);

  // Order the 5 REQUIRED core protections first so optional Notifications can NEVER trap the user!
  const steps: WizardStep[] = useMemo(() => {
    const list: WizardStep[] = [
      {
        id: 'battery',
        title: 'Keep Running in Background',
        shortLabel: 'Background',
        why: 'Stops your phone from putting FocusBloom to sleep while a plan is active.',
        nextScreenTip: 'Tap "Allow" on the system popup that appears.',
        buttonLabel: 'Allow Background Run',
        done: permissions.batteryOptimizationExempt,
        required: true,
        onAction: async () => {
          await requestBatteryOptimizationExemption();
          await refreshPermissions();
        },
      },
      {
        id: 'deviceAdmin',
        title: 'Grey Out Uninstall Button',
        shortLabel: 'Uninstall Guard',
        why: 'Disables Android’s Uninstall button for FocusBloom during locked plans so you cannot impulsively delete it. Other apps stay uninstallable.',
        nextScreenTip: 'Tap "Activate this device admin app" on the next screen.',
        buttonLabel: 'Activate Uninstall Guard',
        done: permissions.deviceAdmin,
        required: true,
        onAction: async () => {
          setAdminFallbackHint(false);
          const active = await requestDeviceAdmin();
          await refreshPermissions();
          if (!active) {
            setAdminFallbackHint(true);
          }
        },
      },
      {
        id: 'usage',
        title: 'Track Daily App Time',
        shortLabel: 'Usage Time',
        why: 'Measures exact minutes used in apps like Instagram or TikTok so your daily allowance is accurate.',
        nextScreenTip: 'FocusBloom opens its own toggle directly—turn "Permit usage access" ON and come back.',
        buttonLabel: 'Turn On Usage Time',
        done: permissions.usageAccess,
        required: true,
        onAction: async () => {
          await openUsageAccessSettings();
        },
      },
      {
        id: 'overlay',
        title: 'Show Block Screen',
        shortLabel: 'Block Screen',
        why: 'Lets FocusBloom instantly display your calm lock screen the second a blocked app opens.',
        nextScreenTip: 'FocusBloom opens its own toggle directly—turn "Allow display over other apps" ON and come back.',
        buttonLabel: 'Turn On Block Screen',
        done: permissions.overlay,
        required: true,
        onAction: async () => {
          await openOverlaySettings();
        },
      },
      {
        id: 'accessibility',
        title: 'Enable Focus Shield',
        shortLabel: 'Focus Shield',
        why: 'Detects blocked apps, social websites, and settings tampering in real time—and locks itself during active plans.',
        nextScreenTip:
          'We highlight "FocusBloom Shield" for you. Tap it (inside Downloaded / Installed apps on some phones) and turn it ON.',
        buttonLabel: 'Open Focus Shield Toggle',
        done: permissions.accessibility,
        required: true,
        onAction: async () => {
          await openAccessibilitySettings();
        },
      },
    ];
    if (permissions.sdkInt >= 33) {
      list.push({
        id: 'notifications',
        title: 'Allow Protection Alerts (Optional)',
        shortLabel: 'Alerts',
        why: 'Shows your live focus timer, study check-in pings, and update alerts.',
        nextScreenTip: 'Tap "Allow" on the popup that appears right here (or skip for now).',
        buttonLabel: 'Allow Alerts',
        done: permissions.postNotifications,
        required: false,
        onAction: async () => {
          await requestPostNotificationsPermission();
          const next = await refreshPermissions();
          if (!next.postNotifications) {
            setNotifDeniedOnce(true);
          }
        },
      });
    }
    return list;
  }, [permissions, refreshPermissions]);

  const requiredSteps = useMemo(() => steps.filter((s) => s.required), [steps]);
  const completedRequiredCount = requiredSteps.filter((s) => s.done).length;
  const totalSteps = steps.length;
  const completedCount = steps.filter((s) => s.done).length;
  const allCoreReady = hasAllCoreProtections(permissions);
  const currentStepIndex = useMemo(
    () => steps.findIndex((s) => !s.done && (s.required || !skippedIds.includes(s.id))),
    [steps, skippedIds]
  );
  const currentStep = currentStepIndex >= 0 ? steps[currentStepIndex] : null;
  const showAllDone = allCoreReady && !currentStep;

  // Auto-refresh & auto-advance the instant the user returns from Android Settings!
  useEffect(() => {
    if (!visible) return;
    refreshPermissions().catch(() => {});

    const sub = AppState.addEventListener('change', (nextState) => {
      if (appStateRef.current.match(/inactive|background/) && nextState === 'active') {
        refreshPermissions().catch(() => {});
      }
      appStateRef.current = nextState;
    });
    const poll = setInterval(() => {
      if (AppState.currentState === 'active') {
        refreshPermissions().catch(() => {});
      }
    }, 1500);

    return () => {
      sub.remove();
      clearInterval(poll);
    };
  }, [visible, refreshPermissions]);

  useEffect(() => {
    if (!visible) {
      prevDoneCountRef.current = -1;
      setShowRestrictedHelp(false);
      setAdminFallbackHint(false);
      setNotifDeniedOnce(false);
      setSkippedIds([]);
      return;
    }
    if (prevDoneCountRef.current >= 0 && completedCount > prevDoneCountRef.current) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setShowRestrictedHelp(false);
      setAdminFallbackHint(false);
      setNotifDeniedOnce(false);
    }
    prevDoneCountRef.current = completedCount;
  }, [completedCount, visible]);

  const handleStepPress = async () => {
    if (!currentStep || busy) return;
    setBusy(true);
    try {
      Haptics.selectionAsync().catch(() => {});
      await currentStep.onAction();
    } finally {
      setBusy(false);
    }
  };

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={closeSetupWizard}
    >
      <View
        style={[
          styles.root,
          {
            backgroundColor: colors.background,
            paddingTop: Math.max(insets.top, 16) + 8,
            paddingBottom: Math.max(insets.bottom, 16) + 8,
          },
        ]}
      >
        {/* Top Bar */}
        <View style={styles.topRow}>
          <View style={styles.rowStart}>
            <View style={[styles.badgeIcon, { backgroundColor: colors.primarySoft }]}>
              <ShieldIcon size={18} color={colors.primaryText} />
            </View>
            <View>
              <Text
                style={[
                  styles.headerTitle,
                  { color: colors.textPrimary, fontFamily: theme.typography.title.fontFamily },
                ]}
              >
                Quick Protection Setup
              </Text>
              <Text style={[styles.headerSub, { color: colors.textMuted }]}>
                {allCoreReady
                  ? 'All 5 core protections active'
                  : `${completedRequiredCount} of ${requiredSteps.length} core shields active · Auto-advances`}
              </Text>
            </View>
          </View>
          <TouchableOpacity
            onPress={closeSetupWizard}
            hitSlop={8}
            accessibilityLabel="Close setup wizard"
            style={[styles.closeBtn, { backgroundColor: colors.surface }]}
          >
            <XIcon size={18} color={colors.textPrimary} />
          </TouchableOpacity>
        </View>

        <View style={{ marginBottom: 14 }}>
          <ProgressBar
            progress={allCoreReady ? 1 : completedRequiredCount / Math.max(1, requiredSteps.length)}
            height={7}
            color={allCoreReady ? colors.success : colors.primary}
          />
        </View>

        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 24 }}
          showsVerticalScrollIndicator={false}
        >
          {reason && !allCoreReady && (
            <Card variant="subtle" padding="sm" style={{ marginBottom: 12 }}>
              <Text style={[styles.reasonText, { color: colors.primaryText }]}>{reason}</Text>
            </Card>
          )}

          {showAllDone || !currentStep ? (
            <Card variant="accent" padding="lg" style={styles.mainCard}>
              <View style={[styles.heroCircle, { backgroundColor: colors.successSoft }]}>
                <CheckIcon size={32} color={colors.successText} strokeWidth={2.6} />
              </View>
              <Text style={[styles.stepTitle, { color: colors.textPrimary, textAlign: 'center' }]}>
                You’re Fully Protected
              </Text>
              <Text
                style={[
                  styles.stepBody,
                  { color: colors.textSecondary, textAlign: 'center', marginTop: 8 },
                ]}
              >
                Uninstall Guard, Focus Shield, Usage Time, Block Screen, and Background Protection are all active. You can now lock strict plans with zero loopholes.
              </Text>
              <Button
                title="Continue to FocusBloom"
                size="lg"
                onPress={closeSetupWizard}
                fullWidth
                style={{ marginTop: 22 }}
              />
            </Card>
          ) : (
            <Card padding="lg" style={styles.mainCard}>
              <View style={[styles.stepPill, { backgroundColor: colors.primarySoft }]}>
                <Text style={[styles.stepPillText, { color: colors.primaryText }]}>
                  {currentStep.required
                    ? `STEP ${currentStepIndex + 1} OF ${requiredSteps.length}`
                    : 'OPTIONAL BONUS STEP'}
                </Text>
              </View>

              <View style={[styles.heroCircle, { backgroundColor: colors.primarySoft }]}>
                {currentStep.id === 'notifications' ? (
                  <BellIcon size={28} color={colors.primaryText} />
                ) : currentStep.id === 'deviceAdmin' ? (
                  <LockIcon size={28} color={colors.primaryText} />
                ) : (
                  <ShieldIcon size={28} color={colors.primaryText} />
                )}
              </View>

              <Text style={[styles.stepTitle, { color: colors.textPrimary, textAlign: 'center' }]}>
                {currentStep.title}
              </Text>

              <Text
                style={[
                  styles.stepBody,
                  { color: colors.textSecondary, textAlign: 'center', marginTop: 8 },
                ]}
              >
                {currentStep.why}
              </Text>

              <View style={[styles.tipBox, { backgroundColor: colors.surfaceAlt }]}>
                <Text style={[styles.tipLabel, { color: colors.primaryText }]}>WHAT TO DO NEXT</Text>
                <Text style={[styles.tipText, { color: colors.textPrimary }]}>
                  {currentStep.nextScreenTip}
                </Text>
              </View>

              <Button
                title={currentStep.buttonLabel}
                size="lg"
                loading={busy}
                onPress={handleStepPress}
                fullWidth
                style={{ marginTop: 18 }}
              />

              {/* Direct fallback if OEM didn't show Device Admin popup */}
              {currentStep.id === 'deviceAdmin' && adminFallbackHint && (
                <Button
                  title="Open Device Admin Settings Directly"
                  variant="secondary"
                  size="sm"
                  onPress={() => {
                    openDeviceAdminSettings().catch(() => {});
                  }}
                  fullWidth
                  style={{ marginTop: 10 }}
                />
              )}

              {/* Optional Notifications skip & App Info fallback if system popup was permanently suppressed */}
              {!currentStep.required && (
                <View style={{ width: '100%', marginTop: 10, gap: 8 }}>
                  {currentStep.id === 'notifications' && notifDeniedOnce && (
                    <Button
                      title="Open Notification Settings in App Info"
                      variant="secondary"
                      size="sm"
                      onPress={() => {
                        openAppInfoSettings().catch(() => {});
                      }}
                      fullWidth
                    />
                  )}
                  <Button
                    title="Skip for Now"
                    variant="outline"
                    size="sm"
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setSkippedIds((prev) =>
                        prev.includes(currentStep.id) ? prev : [...prev, currentStep.id]
                      );
                    }}
                    fullWidth
                  />
                </View>
              )}

              {/* Built-in Android 13-15 Restricted Settings helper right on the Accessibility step */}
              {currentStep.id === 'accessibility' && (
                <View style={{ marginTop: 14, width: '100%' }}>
                  <TouchableOpacity
                    onPress={() => setShowRestrictedHelp((v) => !v)}
                    activeOpacity={0.75}
                    style={[styles.helpToggle, { backgroundColor: colors.surfaceAlt }]}
                  >
                    <HelpCircleIcon size={16} color={colors.primaryText} />
                    <Text style={[styles.helpToggleText, { color: colors.primaryText }]}>
                      {showRestrictedHelp
                        ? 'Hide "Restricted setting" fix'
                        : 'Blocked by "Restricted setting"? Tap here (30 sec fix)'}
                    </Text>
                  </TouchableOpacity>

                  {showRestrictedHelp && (
                    <View style={[styles.helpCard, { backgroundColor: colors.surfaceAlt }]}>
                      <Text style={[styles.helpStep, { color: colors.textPrimary }]}>
                        1. Tap "Open FocusBloom App Info" below.
                      </Text>
                      <Text style={[styles.helpStep, { color: colors.textPrimary }]}>
                        2. Tap the three dots (top-right) and choose "Allow restricted settings", then unlock with PIN/fingerprint.
                      </Text>
                      <Text style={[styles.helpStep, { color: colors.textPrimary }]}>
                        3. Return here and tap "Open Focus Shield Toggle" again.
                      </Text>
                      <Button
                        title="Open FocusBloom App Info"
                        variant="secondary"
                        size="sm"
                        onPress={() => {
                          openAppInfoSettings().catch(() => {});
                        }}
                        fullWidth
                        style={{ marginTop: 10 }}
                      />
                      <Button
                        title="Samsung / Xiaomi / Tecno? View Phone-Specific Steps"
                        variant="outline"
                        size="sm"
                        onPress={() => {
                          closeSetupWizard();
                          setRestrictedGuideOpen(true);
                        }}
                        fullWidth
                        style={{ marginTop: 6 }}
                      />
                    </View>
                  )}
                </View>
              )}
            </Card>
          )}

          {/* Live Compact Protection Checklist */}
          <Text style={[styles.listHeader, { color: colors.textMuted }]}>PROTECTION CHECKLIST</Text>
          <Card padding="sm">
            {steps.map((s, idx) => {
              const isCurrent = currentStep?.id === s.id;
              return (
                <TouchableOpacity
                  key={s.id}
                  disabled={s.done}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    s.onAction().catch(() => {});
                  }}
                  style={[
                    styles.checkRow,
                    idx > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: colors.border,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.checkDot,
                      {
                        backgroundColor: s.done
                          ? colors.successSoft
                          : isCurrent
                            ? colors.primarySoft
                            : colors.surfaceAlt,
                      },
                    ]}
                  >
                    {s.done ? (
                      <CheckIcon size={13} color={colors.successText} strokeWidth={2.6} />
                    ) : (
                      <Text
                        style={{
                          fontSize: 11,
                          fontWeight: '700',
                          color: isCurrent ? colors.primaryText : colors.textMuted,
                        }}
                      >
                        {idx + 1}
                      </Text>
                    )}
                  </View>
                  <Text
                    style={[
                      styles.checkLabel,
                      {
                        color: s.done
                          ? colors.textMuted
                          : isCurrent
                            ? colors.textPrimary
                            : colors.textSecondary,
                      },
                    ]}
                  >
                    {s.title}
                  </Text>
                  <Text
                    style={[
                      styles.checkStatus,
                      {
                        color: s.done
                          ? colors.successText
                          : isCurrent
                            ? colors.primaryText
                            : colors.textMuted,
                      },
                    ]}
                  >
                    {s.done ? 'On' : !s.required ? 'Optional' : isCurrent ? 'Next' : 'Pending'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </Card>

          <Text style={[styles.footerNote, { color: colors.textMuted }]}>
            Why separate toggles? Android protects powerful system shields behind OS toggles so apps cannot lock your phone silently. FocusBloom opens each exact toggle for you and advances automatically.
          </Text>
        </ScrollView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    paddingHorizontal: 18,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  rowStart: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  badgeIcon: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: { fontSize: 18, fontWeight: '600' },
  headerSub: { fontSize: 12, marginTop: 1 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reasonText: { fontSize: 13, fontWeight: '600', lineHeight: 18 },
  mainCard: { alignItems: 'center', marginBottom: 18 },
  stepPill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
    marginBottom: 14,
  },
  stepPillText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6 },
  heroCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  stepTitle: { fontSize: 21, fontWeight: '700', letterSpacing: -0.3 },
  stepBody: { fontSize: 14, lineHeight: 20 },
  tipBox: {
    width: '100%',
    borderRadius: 16,
    padding: 14,
    marginTop: 16,
  },
  tipLabel: { fontSize: 11, fontWeight: '700', letterSpacing: 0.6, marginBottom: 4 },
  tipText: { fontSize: 13, lineHeight: 19 },
  helpToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  helpToggleText: { fontSize: 12, fontWeight: '600' },
  helpCard: {
    borderRadius: 14,
    padding: 12,
    marginTop: 8,
    gap: 6,
  },
  helpStep: { fontSize: 12, lineHeight: 18 },
  listHeader: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.7,
    marginBottom: 8,
    marginLeft: 4,
  },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 8,
  },
  checkDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkLabel: { flex: 1, fontSize: 13, fontWeight: '500' },
  checkStatus: { fontSize: 12, fontWeight: '600' },
  footerNote: {
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
    marginTop: 14,
    paddingHorizontal: 8,
  },
});
