import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  BackHandler,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  AppState,
} from 'react-native';
import { useRouter } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { BellIcon, LockIcon, QrCodeIcon } from '@/components/icons/Icons';
import { useStore } from '@/store';
import {
  getNativeMathQuestion,
  getRingingAlarmState,
  submitNativeMathAnswer,
  verifyQrMission,
  verifyStudyCaptcha,
  verifyTypingMission,
} from '@/native/FocusNative';
import { NativeMathQuestion, RingingAlarmState } from '@/types';

/**
 * Full-Screen Unstoppable Alarm & Study Check-In Mission Screen (`focusbloom://alarm-ring`).
 *
 * Anti-Bypass Guarantees:
 * - Hardware Back button is disabled until the mission is natively verified.
 * - Blocks BOTH long-press context menu AND Android keyboard clipboard-strip pasting
 *   (rejects single-event character jumps > 2 characters on typing & captcha inputs).
 * - Synchronous `useRef` barcode scan lock prevents 60fps duplicate scan races.
 * - Re-syncs automatically when foregrounded or when a new ringing alarm ID arrives.
 */
export default function AlarmRingScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { colors, theme } = useTheme();
  const hydrateFromNative = useStore((s) => s.hydrateFromNative);
  const storeRingingAlarm = useStore((s) => s.ringingAlarm);

  const [state, setState] = useState<RingingAlarmState | null>(null);
  const [textInput, setTextInput] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mathQ, setMathQ] = useState<NativeMathQuestion | null>(null);
  const [useBackupMath, setUseBackupMath] = useState(false);
  const [isDismissing, setIsDismissing] = useState(false);
  const [cameraKey, setCameraKey] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [showEmptyFallback, setShowEmptyFallback] = useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();

  const scanLockRef = useRef(false);
  const dismissedRef = useRef(false);
  const navigatedRef = useRef(false);
  const cooldownTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const navigateBackHome = () => {
    if (navigatedRef.current) return;
    navigatedRef.current = true;
    try {
      if (router.canDismiss()) {
        router.dismissAll();
      } else if (router.canGoBack()) {
        router.back();
      } else {
        router.replace('/(tabs)');
      }
    } catch {
      router.replace('/(tabs)');
    }
  };

  // Disable Android hardware Back button while alarm is active
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => !dismissedRef.current);
    return () => {
      sub.remove();
      if (cooldownTimerRef.current) {
        clearTimeout(cooldownTimerRef.current);
        cooldownTimerRef.current = null;
      }
      if (exitTimerRef.current) {
        clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, []);

  // Safety fallback so this screen can never stall on a blank view if state is unavailable
  useEffect(() => {
    if (state || isDismissing) {
      setShowEmptyFallback(false);
      return;
    }
    const t = setTimeout(() => setShowEmptyFallback(true), 1500);
    return () => clearTimeout(t);
  }, [state, isDismissing]);

  const syncActiveMission = async () => {
    if (dismissedRef.current) return;
    const active = await getRingingAlarmState();
    if (dismissedRef.current) return;
    if (!active) {
      dismissedRef.current = true;
      setIsDismissing(true);
      // Allow any active Android CameraX SurfaceView to unmount cleanly before leaving screen
      exitTimerRef.current = setTimeout(() => {
        navigateBackHome();
      }, 140);
      return;
    }
    setState(active);
    if (active.missionType === 'math') {
      const q = await getNativeMathQuestion(false);
      if (!dismissedRef.current) setMathQ(q);
    } else if (active.missionType === 'qr' && !cameraPermission?.granted) {
      requestCameraPermission().catch(() => {});
    }
  };

  useEffect(() => {
    syncActiveMission();
  }, [storeRingingAlarm?.alarmId]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && !dismissedRef.current) {
        syncActiveMission();
      }
    });
    return () => sub.remove();
  }, []);

  const finishDismiss = async () => {
    if (dismissedRef.current) return;
    dismissedRef.current = true;
    if (cooldownTimerRef.current) {
      clearTimeout(cooldownTimerRef.current);
      cooldownTimerRef.current = null;
    }
    // 1. Unmount CameraView FIRST so Android CameraX SurfaceView releases cleanly
    //    before react-native-screens transitions back to Tabs (prevents black screen).
    setIsDismissing(true);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    await Promise.all([
      hydrateFromNative().catch(() => {}),
      new Promise<void>((resolve) => {
        exitTimerRef.current = setTimeout(resolve, 200);
      }),
    ]);
    navigateBackHome();
  };

  /**
   * Blocks Android keyboard clipboard-strip 1-tap paste & voice dictation dumps
   * by rejecting single-event insertions larger than 2 characters (M1).
   */
  const handleAntiPasteChange = (nextText: string, uppercase: boolean) => {
    const formatted = uppercase ? nextText.toUpperCase() : nextText;
    if (formatted.length - textInput.length > 2) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      setErrorMsg('Pasting is disabled — type each character to wake up.');
      return;
    }
    setTextInput(formatted);
    setErrorMsg(null);
  };

  const handleSubmitCaptcha = async () => {
    const ok = await verifyStudyCaptcha(textInput);
    if (ok) {
      await finishDismiss();
    } else {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      setErrorMsg('Code did not match. Check each character and try again.');
    }
  };

  const handleSubmitTyping = async () => {
    const ok = await verifyTypingMission(textInput);
    if (ok) {
      await finishDismiss();
    } else {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      setErrorMsg('Please type the exact sentence word for word.');
    }
  };

  const handleSubmitMath = async () => {
    const num = parseInt(textInput.trim(), 10);
    if (Number.isNaN(num)) {
      setErrorMsg('Enter a whole number.');
      return;
    }
    const res = await submitNativeMathAnswer(num);
    if (res.correct) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      setTextInput('');
      setErrorMsg(null);
      if (res.completed) {
        await finishDismiss();
      } else {
        setMathQ({
          active: true,
          solved: res.solved ?? 0,
          total: res.total ?? 3,
          question: res.question ?? '',
          isBackup: useBackupMath,
        });
      }
    } else {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
      setErrorMsg('Not quite — solve carefully and try again.');
    }
  };

  const handleSwitchToBackupMath = async () => {
    setUseBackupMath(true);
    setTextInput('');
    setErrorMsg(null);
    const q = await getNativeMathQuestion(true);
    setMathQ(q);
  };

  const handleQrScanned = async (data: string) => {
    if (scanLockRef.current || dismissedRef.current) return;
    scanLockRef.current = true;
    try {
      const ok = await verifyQrMission(data);
      if (ok) {
        await finishDismiss();
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
        setErrorMsg('Different QR/barcode scanned. Find your registered item.');
        cooldownTimerRef.current = setTimeout(() => {
          scanLockRef.current = false;
        }, 1200);
      }
    } catch {
      scanLockRef.current = false;
      setErrorMsg('Could not verify scan. Please try scanning again.');
    }
  };

  if (isDismissing) {
    return (
      <View
        style={[
          styles.screen,
          styles.centeredState,
          { backgroundColor: colors.background },
        ]}
      >
        <View style={[styles.topBadge, { backgroundColor: colors.successSoft, alignSelf: 'center' }]}>
          <BellIcon size={15} color={colors.successText} />
          <Text style={[styles.badgeText, { color: colors.successText }]}>ALARM TURNED OFF</Text>
        </View>
        <Text
          style={[
            styles.title,
            {
              color: colors.textPrimary,
              fontFamily: theme.typography.display.fontFamily,
              textAlign: 'center',
            },
          ]}
        >
          Good job — returning to FocusBloom
        </Text>
      </View>
    );
  }

  if (!state) {
    return (
      <View
        style={[
          styles.screen,
          styles.centeredState,
          { backgroundColor: colors.background },
        ]}
      >
        <Text style={[styles.subtitle, { color: colors.textSecondary, textAlign: 'center' }]}>
          {showEmptyFallback ? 'No active alarm found.' : 'Loading wake-up mission…'}
        </Text>
        {showEmptyFallback && (
          <Button
            title="Return to Home"
            onPress={navigateBackHome}
            variant="primary"
            size="md"
          />
        )}
      </View>
    );
  }

  const effectiveMission = useBackupMath ? 'math' : state.missionType;

  return (
    <KeyboardAvoidingView
      style={[
        styles.screen,
        {
          backgroundColor: colors.background,
          paddingTop: Math.max(insets.top + 16, 48),
          paddingBottom: Math.max(insets.bottom + 16, 24),
        },
      ]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.topBadge, { backgroundColor: colors.dangerSoft }]}>
          <BellIcon size={15} color={colors.dangerText} />
          <Text style={[styles.badgeText, { color: colors.dangerText }]}>
            {state.kind === 'study_ping' ? 'STUDY PRESENCE CHECK-IN' : 'WAKE-UP MISSION ACTIVE'}
          </Text>
        </View>

        <Text
          style={[
            styles.title,
            { color: colors.textPrimary, fontFamily: theme.typography.display.fontFamily },
          ]}
        >
          {state.label}
        </Text>

        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          {state.kind === 'study_ping'
            ? 'Type the code below to confirm you are actively studying. Ignoring it triggers an escalating reminder alarm.'
            : 'Alarm volume escalates automatically until this mission is completed.'}
        </Text>

        {/* 1. Study Presence Captcha Mission */}
        {effectiveMission === 'captcha' && (
          <Card padding="lg" style={styles.card}>
            <Text style={[styles.caption, { color: colors.textSecondary, marginBottom: 8 }]}>
              Enter this check-in code:
            </Text>
            <View style={[styles.codeDisplay, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
              <Text
                selectable={false}
                style={[
                  styles.captchaText,
                  { color: colors.primaryText, fontFamily: theme.typography.mono.fontFamily },
                ]}
              >
                {state.captchaCode.split('').join(' ')}
              </Text>
            </View>
            <TextInput
              value={textInput}
              onChangeText={(t) => handleAntiPasteChange(t, true)}
              placeholder="Type code here"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="characters"
              autoCorrect={false}
              contextMenuHidden={true}
              style={[
                styles.input,
                {
                  backgroundColor: colors.surfaceAlt,
                  borderColor: colors.borderStrong,
                  color: colors.textPrimary,
                  fontFamily: theme.typography.mono.fontFamily,
                  textAlign: 'center',
                  fontSize: 22,
                },
              ]}
            />
            {errorMsg && <Text style={[styles.errorText, { color: colors.dangerText }]}>{errorMsg}</Text>}
            <Button
              title="I’m Studying — Dismiss"
              onPress={handleSubmitCaptcha}
              variant="primary"
              size="lg"
              fullWidth
              style={{ marginTop: 14 }}
            />
          </Card>
        )}

        {/* 2. Native Math Mission (or 8-Problem Hard Backup) */}
        {effectiveMission === 'math' && mathQ && (
          <Card padding="lg" style={styles.card}>
            <View style={styles.rowBetween}>
              <Text style={[styles.caption, { color: colors.warningText, fontWeight: '600' }]}>
                {mathQ.isBackup ? 'BACKUP MISSION (HARD)' : 'MATH MISSION'}
              </Text>
              <Text style={[styles.monoSmall, { color: colors.textSecondary, fontFamily: theme.typography.mono.fontFamily }]}>
                Problem {mathQ.solved + 1} of {mathQ.total}
              </Text>
            </View>

            <View style={[styles.codeDisplay, { backgroundColor: colors.surfaceAlt, borderColor: colors.border, marginTop: 12 }]}>
              <Text
                style={[
                  styles.mathText,
                  { color: colors.textPrimary, fontFamily: theme.typography.mono.fontFamily },
                ]}
              >
                {mathQ.question} = ?
              </Text>
            </View>

            <TextInput
              value={textInput}
              onChangeText={(t) => {
                setTextInput(t);
                setErrorMsg(null);
              }}
              placeholder="Enter answer"
              placeholderTextColor={colors.textMuted}
              keyboardType="number-pad"
              returnKeyType="done"
              onSubmitEditing={handleSubmitMath}
              style={[
                styles.input,
                {
                  backgroundColor: colors.surfaceAlt,
                  borderColor: colors.borderStrong,
                  color: colors.textPrimary,
                  fontFamily: theme.typography.mono.fontFamily,
                  textAlign: 'center',
                  fontSize: 22,
                },
              ]}
            />
            {errorMsg && <Text style={[styles.errorText, { color: colors.dangerText }]}>{errorMsg}</Text>}
            <Button
              title="Submit Answer"
              onPress={handleSubmitMath}
              variant="primary"
              size="lg"
              fullWidth
              style={{ marginTop: 14 }}
            />
          </Card>
        )}

        {/* 3. Type-to-Wake Mission (Anti-Paste Enforced) */}
        {effectiveMission === 'typing' && (
          <Card padding="lg" style={styles.card}>
            <Text style={[styles.caption, { color: colors.textSecondary, marginBottom: 8 }]}>
              Type this sentence carefully (pasting is disabled):
            </Text>
            <View style={[styles.quoteBox, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
              <Text
                selectable={false}
                style={[
                  styles.quoteText,
                  { color: colors.textPrimary, fontFamily: theme.typography.heading.fontFamily },
                ]}
              >
                “{state.typingPhrase}”
              </Text>
            </View>
            <TextInput
              value={textInput}
              onChangeText={(t) => handleAntiPasteChange(t, false)}
              placeholder="Start typing here…"
              placeholderTextColor={colors.textMuted}
              multiline
              autoCorrect={false}
              contextMenuHidden={true}
              style={[
                styles.input,
                {
                  minHeight: 82,
                  backgroundColor: colors.surfaceAlt,
                  borderColor: colors.borderStrong,
                  color: colors.textPrimary,
                  fontSize: 15,
                },
              ]}
            />
            {errorMsg && <Text style={[styles.errorText, { color: colors.dangerText }]}>{errorMsg}</Text>}
            <Button
              title="Verify & Turn Off Alarm"
              onPress={handleSubmitTyping}
              variant="primary"
              size="lg"
              fullWidth
              style={{ marginTop: 14 }}
            />
          </Card>
        )}

        {/* 4. Camera QR / Barcode Scan Mission */}
        {effectiveMission === 'qr' && (
          <Card padding="md" style={styles.card}>
            <View style={styles.rowStart}>
              <QrCodeIcon size={18} color={colors.primaryText} />
              <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                Scan: {state.qrTargetLabel || 'Registered QR / Barcode'}
              </Text>
            </View>

            <View style={styles.cameraContainer}>
              {cameraPermission?.granted ? (
                cameraError ? (
                  <View style={styles.cameraFallback}>
                    <Text
                      style={[
                        styles.caption,
                        { color: '#FFFFFF', textAlign: 'center', marginBottom: 10, paddingHorizontal: 16 },
                      ]}
                    >
                      {cameraError}
                    </Text>
                    <Button
                      title="Retry Camera"
                      onPress={() => {
                        setCameraError(null);
                        setCameraKey((k) => k + 1);
                      }}
                      variant="primary"
                      size="sm"
                    />
                  </View>
                ) : (
                  <CameraView
                    key={cameraKey}
                    style={StyleSheet.absoluteFillObject}
                    facing="back"
                    barcodeScannerSettings={{
                      barcodeTypes: ['qr', 'ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39'],
                    }}
                    onMountError={(e) => {
                      setCameraError(e?.message || 'Camera preview could not start. Tap Retry Camera.');
                    }}
                    onBarcodeScanned={
                      isDismissing
                        ? undefined
                        : (res) => {
                            if (res.data) handleQrScanned(res.data);
                          }
                    }
                  />
                )
              ) : (
                <View style={styles.cameraFallback}>
                  <Button
                    title="Allow Camera to Scan"
                    onPress={() => requestCameraPermission()}
                    variant="primary"
                    size="sm"
                  />
                </View>
              )}
            </View>

            {errorMsg && <Text style={[styles.errorText, { color: colors.dangerText }]}>{errorMsg}</Text>}

            <TouchableOpacity
              onPress={handleSwitchToBackupMath}
              activeOpacity={0.75}
              style={styles.backupLink}
            >
              <LockIcon size={13} color={colors.textMuted} />
              <Text style={[styles.caption, { color: colors.textMuted }]}>
                Away from this item? Switch to 8 hard math problems
              </Text>
            </TouchableOpacity>
          </Card>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  centeredState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    gap: 12,
  },
  content: { paddingHorizontal: 22, paddingBottom: 32 },
  topBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    marginBottom: 14,
  },
  badgeText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5 },
  title: { fontSize: 28, lineHeight: 34, marginBottom: 6 },
  subtitle: { fontSize: 14, lineHeight: 20, marginBottom: 20 },
  card: { marginBottom: 16 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  rowStart: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  bodyMedium: { fontSize: 15, fontWeight: '600' },
  caption: { fontSize: 12, lineHeight: 17 },
  monoSmall: { fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  codeDisplay: {
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 18,
    paddingHorizontal: 14,
    alignItems: 'center',
    marginBottom: 14,
  },
  captchaText: { fontSize: 30, fontWeight: '700', letterSpacing: 4 },
  mathText: { fontSize: 28, fontWeight: '700' },
  quoteBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 14,
    marginBottom: 14,
  },
  quoteText: { fontSize: 17, lineHeight: 24 },
  input: {
    borderWidth: 1.5,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  errorText: { fontSize: 13, marginTop: 8, fontWeight: '500' },
  cameraContainer: {
    width: '100%',
    height: 260,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#181917',
    marginBottom: 8,
  },
  cameraFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backupLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 12,
    paddingVertical: 6,
  },
});
