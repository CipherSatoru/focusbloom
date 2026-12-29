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
import { Button } from '@/components/ui/Button';
import { ShieldIcon, XIcon } from '@/components/icons/Icons';
import {
  openAccessibilitySettings,
  openAppInfoSettings,
  openNotificationAccessSettings,
} from '@/native/FocusNative';

interface RestrictedSettingsGuideModalProps {
  visible: boolean;
  onClose: () => void;
}

type BrandTab = 'standard' | 'samsung' | 'xiaomi';

const GUIDES: Record<
  BrandTab,
  {
    label: string;
    subtitle: string;
    steps: Array<{ title: string; detail: string }>;
  }
> = {
  standard: {
    label: 'Android / Tecno / Pixel',
    subtitle: 'Stock Android, Pixel, Tecno, Infinix, Nokia, Motorola (Android 13–15)',
    steps: [
      {
        title: 'Trigger the lock prompt once first',
        detail:
          'Tap "Open Accessibility" below, tap FocusBloom once, and press OK on Android’s "Restricted setting" popup. Android hides the unlock option until you do this once.',
      },
      {
        title: 'Open FocusBloom App Info',
        detail:
          'Come back here and tap "Open App Info" below to jump straight to FocusBloom’s system page.',
      },
      {
        title: 'Tap the 3-dot menu (⋮) at the top right',
        detail:
          'Look at the top-right corner of the App Info screen and tap the three vertical dots.',
      },
      {
        title: 'Tap "Allow restricted settings"',
        detail:
          'Confirm with your fingerprint, face, or phone PIN. (This only unlocks the switches for FocusBloom—it does not weaken phone security.)',
      },
      {
        title: 'Turn on Focus Shield',
        detail:
          'Return here, tap "Open Accessibility", pick FocusBloom, and switch "Use FocusBloom Shield" ON.',
      },
    ],
  },
  samsung: {
    label: 'Samsung Galaxy',
    subtitle: 'One UI 5 / 6 / 7 (Android 13–15)',
    steps: [
      {
        title: 'Tap FocusBloom in Accessibility once',
        detail:
          'Tap "Open Accessibility" → Installed apps → FocusBloom. Dismiss the "Restricted setting" dialog.',
      },
      {
        title: 'Open FocusBloom App Info',
        detail:
          'Tap "Open App Info" below to open FocusBloom’s Samsung App Info screen.',
      },
      {
        title: 'Tap the 3-dot menu (⋮) in the top right',
        detail:
          'Select "Allow restricted settings" and verify with your screen lock.',
      },
      {
        title: 'Enable Focus Shield & Notifications',
        detail:
          'Go back to Accessibility → Installed apps → FocusBloom and switch it ON.',
      },
    ],
  },
  xiaomi: {
    label: 'Xiaomi / Redmi / POCO',
    subtitle: 'MIUI 14 & HyperOS (Android 13–15)',
    steps: [
      {
        title: 'Open FocusBloom App Info',
        detail:
          'Tap "Open App Info" below to open FocusBloom’s system App Info screen.',
      },
      {
        title: 'Scroll down to "Allow restricted settings"',
        detail:
          'On MIUI / HyperOS, the option is a switch near the bottom of App Info (or under the top-right ⋮ menu). Turn it ON and confirm.',
      },
      {
        title: 'Also allow "Display pop-up windows while running in background"',
        detail:
          'Inside App Info → Other permissions, allow background pop-ups so the blocking shield and wake-up alarm screen can appear immediately.',
      },
      {
        title: 'Enable Focus Shield',
        detail:
          'Tap "Open Accessibility" → Downloaded apps → FocusBloom → switch ON.',
      },
    ],
  },
};

export const RestrictedSettingsGuideModal: React.FC<RestrictedSettingsGuideModalProps> = ({
  visible,
  onClose,
}) => {
  const { colors, theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [brand, setBrand] = useState<BrandTab>('standard');

  const activeGuide = GUIDES[brand];

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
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
        <View style={styles.topRow}>
          <View style={styles.titleRow}>
            <View style={[styles.iconCircle, { backgroundColor: colors.warningSoft }]}>
              <ShieldIcon size={20} color={colors.warningText} />
            </View>
            <View style={{ flex: 1 }}>
              <Text
                style={[
                  styles.title,
                  { color: colors.textPrimary, fontFamily: theme.typography.title.fontFamily },
                ]}
              >
                Allow Restricted Settings
              </Text>
              <Text style={[styles.sub, { color: colors.textMuted }]}>
                One-time Android 13–15 unlock step
              </Text>
            </View>
          </View>
          <TouchableOpacity
            onPress={onClose}
            style={[styles.closeBtn, { backgroundColor: colors.surface }]}
          >
            <XIcon size={18} color={colors.textPrimary} />
          </TouchableOpacity>
        </View>

        {/* Why box */}
        <View style={[styles.whyBox, { backgroundColor: colors.surface }]}>
          <Text style={[styles.whyTitle, { color: colors.textPrimary }]}>
            Why is Accessibility or Notification Access greyed out?
          </Text>
          <Text style={[styles.whyBody, { color: colors.textSecondary }]}>
            On Android 13+, apps installed outside the Play Store start with Accessibility and Notification Access locked until you confirm once inside App Info. It takes 15 seconds.
          </Text>
        </View>

        {/* Phone Brand Selector */}
        <View style={[styles.brandBar, { backgroundColor: colors.surface }]}>
          {(['standard', 'samsung', 'xiaomi'] as BrandTab[]).map((b) => {
            const active = brand === b;
            return (
              <TouchableOpacity
                key={b}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setBrand(b);
                }}
                style={[
                  styles.brandBtn,
                  active && { backgroundColor: colors.primary },
                ]}
              >
                <Text
                  style={[
                    styles.brandBtnText,
                    { color: active ? colors.onPrimary : colors.textSecondary },
                  ]}
                  numberOfLines={1}
                >
                  {b === 'standard' ? 'Android / Tecno' : b === 'samsung' ? 'Samsung' : 'Xiaomi / Redmi'}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <ScrollView contentContainerStyle={styles.stepsScroll} showsVerticalScrollIndicator={false}>
          <Text style={[styles.brandSub, { color: colors.textMuted }]}>
            {activeGuide.subtitle}
          </Text>

          {activeGuide.steps.map((s, idx) => (
            <View key={idx} style={[styles.stepCard, { backgroundColor: colors.surface }]}>
              <View style={[styles.stepNum, { backgroundColor: colors.primarySoft }]}>
                <Text style={[styles.stepNumText, { color: colors.primaryText }]}>
                  {idx + 1}
                </Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.stepTitle, { color: colors.textPrimary }]}>{s.title}</Text>
                <Text style={[styles.stepDetail, { color: colors.textSecondary }]}>{s.detail}</Text>
              </View>
            </View>
          ))}
        </ScrollView>

        {/* Direct Action Buttons — ordered to match Step 1 & Step 2 of the selected brand */}
        <View style={styles.footer}>
          <View style={styles.btnRow}>
            {brand === 'xiaomi' ? (
              <>
                <Button
                  title="1. Open App Info"
                  onPress={() => openAppInfoSettings()}
                  style={{ flex: 1 }}
                />
                <Button
                  title="2. Accessibility"
                  variant="secondary"
                  onPress={() => openAccessibilitySettings()}
                  style={{ flex: 1 }}
                />
              </>
            ) : (
              <>
                <Button
                  title="1. Accessibility"
                  onPress={() => openAccessibilitySettings()}
                  style={{ flex: 1 }}
                />
                <Button
                  title="2. Open App Info"
                  variant="secondary"
                  onPress={() => openAppInfoSettings()}
                  style={{ flex: 1 }}
                />
              </>
            )}
          </View>
          <View style={styles.btnRow}>
            <Button
              title="Notification Access"
              variant="outline"
              size="sm"
              onPress={() => openNotificationAccessSettings()}
              style={{ flex: 1 }}
            />
            <Button
              title="Done"
              variant="ghost"
              size="sm"
              onPress={onClose}
              style={{ flex: 0.7 }}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 18 },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
    gap: 10,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontSize: 19, fontWeight: '600' },
  sub: { fontSize: 12, marginTop: 1 },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  whyBox: {
    padding: 14,
    borderRadius: 18,
    marginBottom: 12,
  },
  whyTitle: { fontSize: 13, fontWeight: '600', marginBottom: 4 },
  whyBody: { fontSize: 13, lineHeight: 18 },
  brandBar: {
    flexDirection: 'row',
    borderRadius: 999,
    padding: 4,
    gap: 4,
    marginBottom: 12,
  },
  brandBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 999,
    alignItems: 'center',
  },
  brandBtnText: { fontSize: 12, fontWeight: '600' },
  brandSub: { fontSize: 12, marginBottom: 10, marginLeft: 4 },
  stepsScroll: { paddingBottom: 18, gap: 10 },
  stepCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    padding: 14,
    borderRadius: 18,
    gap: 12,
  },
  stepNum: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  stepNumText: { fontSize: 12, fontWeight: '700' },
  stepTitle: { fontSize: 14, fontWeight: '600', marginBottom: 3 },
  stepDetail: { fontSize: 13, lineHeight: 18 },
  footer: { paddingTop: 10, gap: 8 },
  btnRow: { flexDirection: 'row', gap: 10 },
});
