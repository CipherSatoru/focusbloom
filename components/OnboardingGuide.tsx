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
  XIcon,
} from '@/components/icons/Icons';
import { isAndroidNative } from '@/native/FocusNative';

export const OnboardingGuide: React.FC = () => {
  const { colors, theme } = useTheme();
  const insets = useSafeAreaInsets();
  const guideModalOpen = useStore((s) => s.guideModalOpen);
  const onboardingSeen = useStore((s) => s.onboardingSeen);
  const restrictedGuideOpen = useStore((s) => s.restrictedGuideOpen);
  const ringingAlarm = useStore((s) => s.ringingAlarm);
  const setGuideModalOpen = useStore((s) => s.setGuideModalOpen);
  const setOnboardingSeen = useStore((s) => s.setOnboardingSeen);

  const [step, setStep] = useState(0);
  const visible =
    (guideModalOpen || !onboardingSeen) && !restrictedGuideOpen && !ringingAlarm?.active;

  const finish = () => {
    setOnboardingSeen(true);
    setGuideModalOpen(false);
    setStep(0);
    if (!isAndroidNative) return;
    const perms = useStore.getState().permissions;
    if (
      !perms.deviceAdmin ||
      !perms.usageAccess ||
      !perms.overlay ||
      !perms.accessibility ||
      !perms.batteryOptimizationExempt
    ) {
      useStore
        .getState()
        .openSetupWizard(
          'Let’s enable your 5 core protections step-by-step (takes ~30 seconds, auto-advances).'
        );
    }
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
      title: 'Quick 5-Shield Guided Setup',
      badge: 'Step 2 of 4',
      icon: <LockIcon size={28} color={colors.primaryText} />,
      body:
        'Right after this tour, Guided Setup opens each of the 5 Android protections for you one-by-one and advances automatically—no hunting through Settings.',
      bullets: [
        'Uninstall Guard (Device Admin) greys out FocusBloom’s Uninstall button while your plan is locked.',
        'Usage Access, Display Over Apps, Background Battery, and Focus Shield (Accessibility) enforce exact timers and stop tampering.',
        'All 5 core shields are required before locking a strict plan so there are zero easy loopholes.',
      ],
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
