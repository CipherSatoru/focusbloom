import React, { useState } from 'react';
import {
  View,
  Text,
  Modal,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { useStore } from '@/store';
import { Button } from '@/components/ui/Button';
import {
  ShieldIcon,
  LockIcon,
  ClockIcon,
  TrophyIcon,
  CheckIcon,
  XIcon,
} from '@/components/icons/Icons';
import {
  openAccessibilitySettings,
  openOverlaySettings,
  openUsageAccessSettings,
  requestDeviceAdmin,
} from '@/native/FocusNative';

export const OnboardingGuide: React.FC = () => {
  const { colors, theme } = useTheme();
  const insets = useSafeAreaInsets();
  const guideModalOpen = useStore((s) => s.guideModalOpen);
  const onboardingSeen = useStore((s) => s.onboardingSeen);
  const restrictedGuideOpen = useStore((s) => s.restrictedGuideOpen);
  const setGuideModalOpen = useStore((s) => s.setGuideModalOpen);
  const setOnboardingSeen = useStore((s) => s.setOnboardingSeen);
  const setRestrictedGuideOpen = useStore((s) => s.setRestrictedGuideOpen);
  const permissions = useStore((s) => s.permissions);
  const refreshPermissions = useStore((s) => s.refreshPermissions);

  const [step, setStep] = useState(0);
  const visible = (guideModalOpen || !onboardingSeen) && !restrictedGuideOpen;

  const finish = () => {
    setOnboardingSeen(true);
    setGuideModalOpen(false);
    setStep(0);
  };

  const handleActivateAdmin = async () => {
    await requestDeviceAdmin();
    await refreshPermissions();
  };

  const steps = [
    {
      title: 'Welcome to FocusBloom',
      badge: 'Step 1 of 4',
      icon: <ShieldIcon size={28} color={colors.primaryText} />,
      body:
        'FocusBloom keeps your social media limits strict—without touching the apps or study websites you need.',
      bullets: [
        'Only blocks the exact apps & domains you choose (or all social media if you opt in).',
        'Chrome, Wikipedia, Google Docs, and university study sites stay fast and usable.',
        'Uninstall Guard protects ONLY FocusBloom while a plan is locked—you can uninstall any other app freely.',
      ],
    },
    {
      title: 'Turn on core shields',
      badge: 'Step 2 of 4',
      icon: <LockIcon size={28} color={colors.primaryText} />,
      body:
        'Enable these 4 Android permissions so FocusBloom can enforce timers and prevent impulsive uninstalling.',
      bullets: [],
    },
    {
      title: 'How strict plans work',
      badge: 'Step 3 of 4',
      icon: <ClockIcon size={28} color={colors.primaryText} />,
      body:
        'Before locking, pick your apps freely, remove any you do not want, and type or roll exact daily minutes and days.',
      bullets: [
        'Once locked, a visual progress bar tracks your countdown.',
        'While locked, you can ADD more apps or LOWER minutes—never remove apps or raise minutes.',
        'Need a quick sprint? Use Instant Focus Lock on Home for custom hours, minutes, or seconds.',
      ],
    },
    {
      title: 'Built for students & XP',
      badge: 'Step 4 of 4',
      icon: <TrophyIcon size={28} color={colors.primaryText} />,
      body:
        'Stay sharp with periodic Study Check-In pings, unstoppable QR/Math Wake-Up Alarms, Daily Quests, and 50 XP Levels.',
      bullets: [
        'Study Mode pings you periodically with a short code so you do not drift off.',
        'Alarms escalate volume and require Math, Typing, or scanning a QR code to stop.',
        'Open the top-left menu anytime for Online Domain Sync, Auto-Updates, or this guide.',
      ],
    },
  ];

  const current = steps[step];

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={finish}>
      <View
        style={[
          styles.container,
          {
            backgroundColor: colors.background,
            paddingTop: Math.max(insets.top, 16) + 8,
            paddingBottom: Math.max(insets.bottom, 16) + 12,
          },
        ]}
      >
        {/* Top bar */}
        <View style={styles.topRow}>
          <View style={[styles.stepBadge, { backgroundColor: colors.primarySoft }]}>
            <Text style={[styles.stepBadgeText, { color: colors.primaryText }]}>{current.badge}</Text>
          </View>
          <TouchableOpacity
            onPress={finish}
            style={[styles.skipBtn, { backgroundColor: colors.surface }]}
          >
            <XIcon size={16} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.body} showsVerticalScrollIndicator={false}>
          <View style={[styles.heroIcon, { backgroundColor: colors.primarySoft }]}>
            {current.icon}
          </View>

          <Text
            style={[
              styles.title,
              { color: colors.textPrimary, fontFamily: theme.typography.display.fontFamily },
            ]}
          >
            {current.title}
          </Text>
          <Text style={[styles.lead, { color: colors.textSecondary }]}>{current.body}</Text>

          {step === 1 ? (
            <View style={styles.permList}>
              {[
                {
                  key: 'acc',
                  title: 'Focus Shield (Accessibility)',
                  sub: 'Detects blocked apps & social URLs',
                  active: permissions.accessibility,
                  onPress: async () => {
                    await openAccessibilitySettings();
                    await refreshPermissions();
                  },
                },
                {
                  key: 'usage',
                  title: 'Usage Access',
                  sub: 'Tracks exact daily minutes used',
                  active: permissions.usageAccess,
                  onPress: async () => {
                    await openUsageAccessSettings();
                    await refreshPermissions();
                  },
                },
                {
                  key: 'overlay',
                  title: 'Display Over Other Apps',
                  sub: 'Shows the calm pause screen when time is up',
                  active: permissions.overlay,
                  onPress: async () => {
                    await openOverlaySettings();
                    await refreshPermissions();
                  },
                },
                {
                  key: 'admin',
                  title: 'Uninstall Guard (Device Admin)',
                  sub: 'Stops FocusBloom itself from being uninstalled while locked',
                  active: permissions.deviceAdmin,
                  onPress: handleActivateAdmin,
                },
              ].map((item) => (
                <TouchableOpacity
                  key={item.key}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    item.onPress();
                  }}
                  activeOpacity={0.75}
                  style={[styles.permRow, { backgroundColor: colors.surface }]}
                >
                  <View
                    style={[
                      styles.permDot,
                      {
                        backgroundColor: item.active ? colors.successSoft : colors.surfaceAlt,
                      },
                    ]}
                  >
                    {item.active ? (
                      <CheckIcon size={15} color={colors.successText} />
                    ) : (
                      <LockIcon size={14} color={colors.textMuted} />
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.permTitle, { color: colors.textPrimary }]}>
                      {item.title}
                    </Text>
                    <Text style={[styles.permSub, { color: colors.textMuted }]}>{item.sub}</Text>
                  </View>
                  <Text
                    style={[
                      styles.permAction,
                      { color: item.active ? colors.successText : colors.primaryText },
                    ]}
                  >
                    {item.active ? 'Active' : 'Allow'}
                  </Text>
                </TouchableOpacity>
              ))}

              {!permissions.accessibility && (
                <TouchableOpacity
                  onPress={() => setRestrictedGuideOpen(true)}
                  style={[styles.helperBox, { backgroundColor: colors.warningSoft }]}
                >
                  <Text style={[styles.helperTitle, { color: colors.warningText }]}>
                    Greyed out? Open the “Restricted Setting” Step-by-Step Guide
                  </Text>
                  <Text style={[styles.helperSub, { color: colors.textSecondary }]}>
                    Android 13–15 locks Accessibility for apps installed outside the Play Store until you allow it once in App Info. Tap here for Android, Tecno, Samsung, and Xiaomi steps.
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          ) : (
            <View style={styles.bulletList}>
              {current.bullets.map((b, i) => (
                <View key={i} style={[styles.bulletCard, { backgroundColor: colors.surface }]}>
                  <View style={[styles.bulletNum, { backgroundColor: colors.primarySoft }]}>
                    <Text style={[styles.bulletNumText, { color: colors.primaryText }]}>
                      {i + 1}
                    </Text>
                  </View>
                  <Text style={[styles.bulletText, { color: colors.textPrimary }]}>{b}</Text>
                </View>
              ))}
            </View>
          )}
        </ScrollView>

        {/* Progress dots + footer buttons */}
        <View style={styles.footer}>
          <View style={styles.dots}>
            {steps.map((_, i) => (
              <View
                key={i}
                style={[
                  styles.dot,
                  {
                    width: i === step ? 22 : 7,
                    backgroundColor: i === step ? colors.primary : colors.borderStrong,
                  },
                ]}
              />
            ))}
          </View>
          <View style={styles.btnRow}>
            {step > 0 ? (
              <Button
                title="Back"
                variant="outline"
                onPress={() => setStep((s) => Math.max(0, s - 1))}
                style={{ flex: 1 }}
              />
            ) : (
              <Button title="Skip" variant="ghost" onPress={finish} style={{ flex: 1 }} />
            )}
            <Button
              title={step === steps.length - 1 ? 'Start Using FocusBloom' : 'Continue'}
              onPress={() => {
                if (step === steps.length - 1) {
                  finish();
                } else {
                  setStep((s) => s + 1);
                }
              }}
              style={{ flex: 1.5 }}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 20,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 18,
  },
  stepBadge: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 999,
  },
  stepBadgeText: {
    fontSize: 12,
    fontWeight: '600',
  },
  skipBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    paddingBottom: 24,
  },
  heroIcon: {
    width: 60,
    height: 60,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  title: {
    fontSize: 28,
    lineHeight: 34,
    marginBottom: 10,
  },
  lead: {
    fontSize: 15,
    lineHeight: 22,
    marginBottom: 20,
  },
  bulletList: {
    gap: 10,
  },
  bulletCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 15,
    borderRadius: 18,
    gap: 12,
  },
  bulletNum: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  bulletNumText: {
    fontSize: 12,
    fontWeight: '700',
  },
  bulletText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
  permList: {
    gap: 10,
  },
  permRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 18,
    gap: 12,
  },
  permDot: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  permTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  permSub: {
    fontSize: 12,
    marginTop: 2,
  },
  permAction: {
    fontSize: 13,
    fontWeight: '600',
  },
  helperBox: {
    padding: 14,
    borderRadius: 16,
    marginTop: 4,
  },
  helperTitle: {
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 4,
  },
  helperSub: {
    fontSize: 12,
    lineHeight: 17,
  },
  footer: {
    paddingTop: 12,
    gap: 14,
  },
  dots: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  dot: {
    height: 7,
    borderRadius: 4,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
  },
});
