import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  Switch,
  TextInput,
  Alert,
  Modal,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { Header } from '@/components/Header';
import { BottomNav } from '@/components/BottomNav';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import {
  BellIcon,
  BookIcon,
  CheckIcon,
  ClockIcon,
  PlusIcon,
  QrCodeIcon,
} from '@/components/icons/Icons';
import { useStore } from '@/store';
import {
  configureStudyPing,
  deleteStudentAlarm,
  endNativeFocusSessionEarly,
  saveStudentAlarm,
  startNativeFocusSession,
  triggerTestAlarmNow,
  triggerTestStudyPing,
} from '@/native/FocusNative';
import { AlarmMissionType, MathDifficulty, StudentAlarm } from '@/types';
import {
  formatAlarmTime,
  formatClockTimer,
  getDaysUntilDate,
} from '@/utils/progression';

const STUDY_PRESETS = [15, 25, 45, 60];
const PING_INTERVALS = [
  { label: 'Off', min: 0 },
  { label: '15m', min: 15 },
  { label: '20m', min: 20 },
  { label: '30m', min: 30 },
  { label: '45m', min: 45 },
];
const DAY_CHIPS = [
  { id: 1, short: 'S' },
  { id: 2, short: 'M' },
  { id: 3, short: 'T' },
  { id: 4, short: 'W' },
  { id: 5, short: 'T' },
  { id: 6, short: 'F' },
  { id: 7, short: 'S' },
];

export default function FocusScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ tab?: string }>();
  const { colors, theme } = useTheme();

  const snapshot = useStore((s) => s.snapshot);
  const alarms = useStore((s) => s.alarms);
  const habits = useStore((s) => s.habits);
  const examGoals = useStore((s) => s.examGoals);
  const studyPingIntervalMin = useStore((s) => s.studyPingIntervalMin);
  const setStudyPingIntervalMin = useStore((s) => s.setStudyPingIntervalMin);
  const strictFocusDefault = useStore((s) => s.strictFocusDefault);
  const setStrictFocusDefault = useStore((s) => s.setStrictFocusDefault);
  const hydrateFromNative = useStore((s) => s.hydrateFromNative);
  const refreshAlarmsAndRoutines = useStore((s) => s.refreshAlarmsAndRoutines);
  const toggleHabitToday = useStore((s) => s.toggleHabitToday);
  const addHabit = useStore((s) => s.addHabit);
  const deleteHabit = useStore((s) => s.deleteHabit);
  const addExamGoal = useStore((s) => s.addExamGoal);
  const deleteExamGoal = useStore((s) => s.deleteExamGoal);

  const [subTab, setSubTab] = useState<'study' | 'alarms' | 'habits'>(
    params.tab === 'alarms' ? 'alarms' : params.tab === 'habits' ? 'habits' : 'study'
  );
  const [selectedMins, setSelectedMins] = useState(25);
  const [localCountdown, setLocalCountdown] = useState(0);

  // Alarm editor modal state (single Modal renders either editor OR inline CameraView scanner!)
  const [showAlarmModal, setShowAlarmModal] = useState(false);
  const [alarmHour, setAlarmHour] = useState(6);
  const [alarmMinute, setAlarmMinute] = useState(30);
  const [alarmDays, setAlarmDays] = useState<number[]>([2, 3, 4, 5, 6]);
  const [alarmLabel, setAlarmLabel] = useState('Morning Study Alarm');
  const [missionType, setMissionType] = useState<AlarmMissionType>('math');
  const [mathDifficulty, setMathDifficulty] = useState<MathDifficulty>('medium');
  const [mathCount, setMathCount] = useState(3);
  const [typingPhrase, setTypingPhrase] = useState('I am awake and ready to study today');
  const [qrTargetValue, setQrTargetValue] = useState('');
  const [qrTargetLabel, setQrTargetLabel] = useState('');
  const [showQrRegisterScanner, setShowQrRegisterScanner] = useState(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const qrRegisterLockRef = useRef(false);

  // Add Habit & Exam state
  const [newHabitName, setNewHabitName] = useState('');
  const [newExamTitle, setNewExamTitle] = useState('');
  const [newExamDaysFromNow, setNewExamDaysFromNow] = useState('14');

  const activeFocus = snapshot.activeFocusSession;
  const isStrictPingLocked = Boolean(activeFocus?.strict && studyPingIntervalMin > 0);

  useEffect(() => {
    if (params.tab === 'alarms') setSubTab('alarms');
  }, [params.tab]);

  useEffect(() => {
    if (!activeFocus) {
      setLocalCountdown(0);
      return;
    }
    setLocalCountdown(activeFocus.remainingSeconds);
    const id = setInterval(() => {
      setLocalCountdown((prev) => {
        if (prev <= 1) {
          hydrateFromNative();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [activeFocus?.sessionId, activeFocus?.remainingSeconds]);

  const handleStartFocus = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    await configureStudyPing(studyPingIntervalMin);
    await startNativeFocusSession(selectedMins, strictFocusDefault);
    await hydrateFromNative();
  };

  const handleEndFocusEarly = async () => {
    const res = await endNativeFocusSessionEarly();
    if (!res.success) {
      Alert.alert('Strict Focus Active', res.message);
      return;
    }
    await hydrateFromNative();
  };

  const handleSelectPingInterval = async (minutes: number) => {
    const ok = await configureStudyPing(minutes);
    if (!ok) {
      Alert.alert(
        'Strict Check-In Locked',
        'You cannot turn off or lengthen Study Presence Check-In during an active Strict Focus Session.'
      );
      return;
    }
    Haptics.selectionAsync().catch(() => {});
    setStudyPingIntervalMin(minutes);
  };

  const handleTestPing = async () => {
    const code = await triggerTestStudyPing();
    if (!code) {
      Alert.alert('Check-In Active', 'An alarm or check-in is already active.');
      return;
    }
    await hydrateFromNative();
    router.replace('/alarm-ring');
  };

  const handleSaveNewAlarm = async () => {
    if (missionType === 'qr' && !qrTargetValue.trim()) {
      Alert.alert(
        'Scan a QR or Barcode first',
        'Tap "Scan QR / Barcode Now" to register a physical item (like a textbook barcode or bathroom QR code).'
      );
      return;
    }
    const alarm: StudentAlarm = {
      id: `alarm-${Date.now()}`,
      hour: alarmHour,
      minute: alarmMinute,
      daysOfWeek: alarmDays,
      label: alarmLabel.trim() || 'Morning Study Alarm',
      enabled: true,
      missionType,
      mathDifficulty,
      mathCount,
      typingPhrase: typingPhrase.trim() || 'I am awake and ready to study today',
      qrTargetValue: qrTargetValue.trim(),
      qrTargetLabel: qrTargetLabel.trim() || 'Registered item',
      escalatingVolume: true,
      startVolumePercent: 45,
    };
    const ok = await saveStudentAlarm(alarm);
    if (!ok) {
      Alert.alert('Cannot Save', 'Unable to modify an alarm that is currently ringing.');
      return;
    }
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    setShowQrRegisterScanner(false);
    setShowAlarmModal(false);
    await refreshAlarmsAndRoutines();
  };

  const handleToggleAlarm = async (alarm: StudentAlarm, enabled: boolean) => {
    const ok = await saveStudentAlarm({ ...alarm, enabled });
    if (!ok) {
      Alert.alert('Alarm Ringing', 'Complete the wake-up mission before changing this alarm.');
      return;
    }
    await refreshAlarmsAndRoutines();
  };

  const handleDeleteAlarm = (alarm: StudentAlarm) => {
    Alert.alert(
      'Delete Wake-Up Alarm?',
      `Remove "${alarm.label}" (${formatAlarmTime(alarm.hour, alarm.minute)})?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const ok = await deleteStudentAlarm(alarm.id);
            if (!ok) {
              Alert.alert('Alarm Ringing', 'You cannot delete an alarm while it is ringing.');
              return;
            }
            await refreshAlarmsAndRoutines();
          },
        },
      ]
    );
  };

  const handleTestAlarm = async (alarmId: string) => {
    const ok = await triggerTestAlarmNow(alarmId);
    if (!ok) {
      Alert.alert('Alarm Active', 'Another alarm is already ringing.');
      return;
    }
    await hydrateFromNative();
    router.replace('/alarm-ring');
  };

  const handleOpenQrRegister = async () => {
    if (!cameraPermission?.granted) {
      const res = await requestCameraPermission();
      if (!res.granted) {
        Alert.alert('Camera needed', 'Allow camera access to scan a QR code or barcode.');
        return;
      }
    }
    qrRegisterLockRef.current = false;
    setShowQrRegisterScanner(true);
  };

  const dayKey = snapshot.logicalDayKey || new Date().toISOString().slice(0, 10);

  const sortedExams = useMemo(
    () =>
      examGoals
        .map((e) => ({ ...e, daysLeft: getDaysUntilDate(e.targetDate) }))
        .sort((a, b) => a.daysLeft - b.daysLeft),
    [examGoals]
  );

  const handleAddExam = () => {
    const title = newExamTitle.trim();
    const days = Math.max(0, parseInt(newExamDaysFromNow, 10) || 7);
    if (!title) return;
    const d = new Date(Date.now() + days * 86_400_000);
    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
    addExamGoal(title, ymd, 60);
    setNewExamTitle('');
    setNewExamDaysFromNow('14');
    Haptics.selectionAsync().catch(() => {});
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Header
        title="Focus & Alarms"
        subtitle="Study check-ins, wake-up missions & habits"
      />

      {/* Clean Segmented Sub-Switcher */}
      <View style={styles.segmentWrap}>
        <View style={[styles.segmentBar, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
          {[
            { id: 'study', label: 'Study Timer' },
            { id: 'alarms', label: 'Wake Alarms' },
            { id: 'habits', label: 'Habits & Exams' },
          ].map((t) => {
            const active = subTab === t.id;
            return (
              <TouchableOpacity
                key={t.id}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setSubTab(t.id as 'study' | 'alarms' | 'habits');
                }}
                style={[
                  styles.segmentBtn,
                  active && { backgroundColor: colors.surface },
                ]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    {
                      color: active ? colors.textPrimary : colors.textSecondary,
                      fontWeight: active ? '600' : '400',
                    },
                  ]}
                >
                  {t.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* ─── SUB-TAB 1: STUDY TIMER + STAY-AWAKE CAPTCHA PING ─── */}
        {subTab === 'study' && (
          <>
            <Card padding="lg" style={styles.gap}>
              <View style={styles.rowBetween}>
                <Text
                  style={[
                    styles.caption,
                    { color: colors.textSecondary, fontFamily: theme.typography.bodyMedium.fontFamily },
                  ]}
                >
                  {activeFocus ? 'SESSION IN PROGRESS' : 'READY FOR DEEP STUDY'}
                </Text>
                {activeFocus?.strict && (
                  <View style={[styles.pillBadge, { backgroundColor: colors.dangerSoft }]}>
                    <Text style={[styles.pillBadgeText, { color: colors.dangerText }]}>Strict Lock</Text>
                  </View>
                )}
              </View>

              <Text
                style={[
                  styles.bigTimer,
                  {
                    color: colors.textPrimary,
                    fontFamily: theme.typography.mono.fontFamily,
                  },
                ]}
              >
                {formatClockTimer(activeFocus ? localCountdown : selectedMins * 60)}
              </Text>

              <Text style={[styles.bodySmall, { color: colors.textSecondary, marginBottom: 16 }]}>
                Your remaining daily app minutes (like Instagram’s 30m) are paused — not used — while a Focus Session runs.
              </Text>

              {!activeFocus ? (
                <>
                  <View style={[styles.pillsRow, { marginBottom: 16 }]}>
                    {STUDY_PRESETS.map((m) => {
                      const sel = selectedMins === m;
                      return (
                        <TouchableOpacity
                          key={m}
                          onPress={() => setSelectedMins(m)}
                          style={[
                            styles.chip,
                            {
                              flex: 1,
                              backgroundColor: sel ? colors.primary : colors.surfaceAlt,
                            },
                          ]}
                        >
                          <Text style={{ color: sel ? colors.primaryOnFill : colors.textPrimary, fontSize: 13, fontWeight: '600' }}>
                            {m}m
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  <View style={[styles.rowBetween, { marginBottom: 16 }]}>
                    <View style={styles.flex1}>
                      <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                        Strict Focus Lock
                      </Text>
                      <Text style={[styles.caption, { color: colors.textSecondary }]}>
                        Cannot cancel early; survives phone restarts
                      </Text>
                    </View>
                    <Switch
                      value={strictFocusDefault}
                      onValueChange={setStrictFocusDefault}
                      trackColor={{ false: colors.border, true: colors.primary }}
                      thumbColor="#FFFFFF"
                    />
                  </View>

                  <Button
                    title={`Start ${selectedMins}-Min Study Session`}
                    onPress={handleStartFocus}
                    variant="primary"
                    size="lg"
                    fullWidth
                    icon={<ClockIcon size={18} color={colors.primaryOnFill} />}
                  />
                </>
              ) : (
                <View style={{ gap: 10 }}>
                  {!activeFocus.strict && (
                    <Button
                      title="End Early (Forfeits Session XP)"
                      onPress={handleEndFocusEarly}
                      variant="outline"
                      fullWidth
                    />
                  )}
                  <Text style={[styles.caption, { color: colors.primaryText }]}>
                    Completing 10+ minutes earns +25 XP + 1 XP per minute (and unlocks Morning Routine Lock).
                  </Text>
                </View>
              )}
            </Card>

            {/* Stay-Awake Study Presence Check-In ("Captcha Ping") */}
            <Card header="Study Presence Check-In" padding="md" style={styles.gap}>
              <Text style={[styles.bodySmall, { color: colors.textSecondary, marginBottom: 12 }]}>
                Periodically pings you during Study Mode with a 5-character code to confirm you’re awake and studying. If you don’t enter it within 60 seconds, an escalating alarm reminds you to get back to work.
              </Text>

              <View style={[styles.pillsRow, { marginBottom: 14 }]}>
                {PING_INTERVALS.map((p) => {
                  const sel = studyPingIntervalMin === p.min;
                  const disabledByStrict =
                    isStrictPingLocked && (p.min === 0 || p.min > studyPingIntervalMin);
                  return (
                    <TouchableOpacity
                      key={p.min}
                      disabled={disabledByStrict}
                      onPress={() => handleSelectPingInterval(p.min)}
                      style={[
                        styles.chip,
                        {
                          flex: 1,
                          backgroundColor: sel ? colors.primary : colors.surfaceAlt,
                          opacity: disabledByStrict ? 0.35 : 1,
                        },
                      ]}
                    >
                      <Text style={{ color: sel ? colors.primaryOnFill : colors.textPrimary, fontSize: 12, fontWeight: '600' }}>
                        {p.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Button
                title="Test Check-In Ping Now"
                onPress={handleTestPing}
                variant="secondary"
                size="sm"
                style={{ alignSelf: 'flex-start' }}
              />
            </Card>
          </>
        )}

        {/* ─── SUB-TAB 2: UNSTOPPABLE STUDENT WAKE-UP ALARMS ─── */}
        {subTab === 'alarms' && (
          <>
            <Card variant="soft" padding="md" style={styles.gap}>
              <View style={styles.rowBetween}>
                <View style={styles.flex1}>
                  <Text
                    style={[
                      styles.cardTitle,
                      { color: colors.textPrimary, fontFamily: theme.typography.heading.fontFamily },
                    ]}
                  >
                    Unstoppable Wake-Up Alarms
                  </Text>
                  <Text style={[styles.bodySmall, { color: colors.textSecondary, marginTop: 4 }]}>
                    Volume ramps up every 8 seconds, overrides Volume Down, blocks the power menu, and resumes ringing automatically even if the phone restarts — until you complete your wake-up mission.
                  </Text>
                </View>
              </View>
              <Button
                title="New Wake-Up Alarm"
                onPress={() => {
                  setShowQrRegisterScanner(false);
                  setShowAlarmModal(true);
                }}
                variant="primary"
                size="sm"
                icon={<PlusIcon size={16} color={colors.primaryOnFill} />}
                style={{ alignSelf: 'flex-start', marginTop: 12 }}
              />
            </Card>

            {alarms.length === 0 ? (
              <Card padding="md" style={styles.gap}>
                <Text style={[styles.bodySmall, { color: colors.textSecondary }]}>
                  No wake-up alarms yet. Create one with a Math, Type-to-Wake, or Bathroom/Desk QR & Barcode scan mission.
                </Text>
              </Card>
            ) : (
              alarms.map((alarm) => {
                const missionLabel =
                  alarm.missionType === 'qr'
                    ? `QR / Barcode: ${alarm.qrTargetLabel || 'Registered item'}`
                    : alarm.missionType === 'typing'
                      ? 'Type-to-Wake sentence'
                      : `Math (${alarm.mathCount} ${alarm.mathDifficulty})`;
                return (
                  <Card key={alarm.id} padding="md" style={styles.gap}>
                    <View style={styles.rowBetween}>
                      <View style={styles.flex1}>
                        <Text
                          style={[
                            styles.alarmTimeText,
                            { color: colors.textPrimary, fontFamily: theme.typography.mono.fontFamily },
                          ]}
                        >
                          {formatAlarmTime(alarm.hour, alarm.minute)}
                        </Text>
                        <Text style={[styles.bodyMedium, { color: colors.textPrimary, marginTop: 2 }]}>
                          {alarm.label}
                        </Text>
                        <Text style={[styles.caption, { color: colors.ochreText, marginTop: 2 }]}>
                          {missionLabel} · Escalating volume
                        </Text>
                      </View>
                      <Switch
                        value={alarm.enabled}
                        onValueChange={(v) => handleToggleAlarm(alarm, v)}
                        trackColor={{ false: colors.border, true: colors.primary }}
                        thumbColor="#FFFFFF"
                      />
                    </View>
                    <View style={[styles.rowBetween, { marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border }]}>
                      <Button
                        title="Test Mission"
                        onPress={() => handleTestAlarm(alarm.id)}
                        variant="secondary"
                        size="sm"
                      />
                      <Button
                        title="Delete"
                        onPress={() => handleDeleteAlarm(alarm)}
                        variant="ghost"
                        size="sm"
                      />
                    </View>
                  </Card>
                );
              })
            )}
          </>
        )}

        {/* ─── SUB-TAB 3: DAILY HABITS & EXAM COUNTDOWNS ─── */}
        {subTab === 'habits' && (
          <>
            <Card header="Daily Off-Screen Habits (+30 XP)" padding="md" style={styles.gap}>
              {habits.map((h, idx) => {
                const done = h.completedDates.includes(dayKey);
                return (
                  <View
                    key={h.id}
                    style={[
                      styles.habitRow,
                      idx > 0 && { borderTopWidth: 1, borderTopColor: colors.border },
                    ]}
                  >
                    <TouchableOpacity
                      onPress={async () => {
                        const xp = await toggleHabitToday(h.id);
                        if (xp > 0) {
                          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                        } else {
                          Haptics.selectionAsync().catch(() => {});
                        }
                      }}
                      activeOpacity={0.75}
                      style={[
                        styles.checkBox,
                        {
                          backgroundColor: done ? colors.primary : 'transparent',
                          borderColor: done ? colors.primary : colors.borderStrong,
                        },
                      ]}
                    >
                      {done && <CheckIcon size={14} color={colors.primaryOnFill} />}
                    </TouchableOpacity>
                    <View style={styles.flex1}>
                      <Text
                        style={[
                          styles.bodyMedium,
                          {
                            color: done ? colors.textMuted : colors.textPrimary,
                            textDecorationLine: done ? 'line-through' : 'none',
                          },
                        ]}
                      >
                        {h.name}
                      </Text>
                      {h.note ? (
                        <Text style={[styles.caption, { color: colors.textSecondary }]}>{h.note}</Text>
                      ) : null}
                    </View>
                    <TouchableOpacity onPress={() => deleteHabit(h.id)} style={{ padding: 6 }}>
                      <Text style={[styles.caption, { color: colors.textMuted }]}>Remove</Text>
                    </TouchableOpacity>
                  </View>
                );
              })}

              <View style={[styles.inlineAddRow, { marginTop: 12 }]}>
                <TextInput
                  value={newHabitName}
                  onChangeText={setNewHabitName}
                  placeholder="Add a daily habit..."
                  placeholderTextColor={colors.textMuted}
                  style={[
                    styles.input,
                    { flex: 1, backgroundColor: colors.surfaceAlt, borderColor: colors.border, color: colors.textPrimary },
                  ]}
                />
                <Button
                  title="Add"
                  size="sm"
                  variant="secondary"
                  onPress={() => {
                    if (!newHabitName.trim()) return;
                    addHabit(newHabitName, '');
                    setNewHabitName('');
                  }}
                />
              </View>
            </Card>

            {/* Student Exam Countdown Tracker */}
            <Card
              header="Exam & Deadline Countdowns"
              headerRight={<BookIcon size={17} color={colors.ochreText} />}
              padding="md"
              style={styles.gap}
            >
              <Text style={[styles.caption, { color: colors.textSecondary, marginBottom: 10 }]}>
                Keep upcoming exams visible on Today so you remember what you’re working toward.
              </Text>

              {sortedExams.map((exam, idx) => (
                <View
                  key={exam.id}
                  style={[
                    styles.rowBetween,
                    { paddingVertical: 10 },
                    idx > 0 && { borderTopWidth: 1, borderTopColor: colors.border },
                  ]}
                >
                  <View style={styles.flex1}>
                    <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>{exam.title}</Text>
                    <Text style={[styles.caption, { color: colors.textMuted }]}>{exam.targetDate}</Text>
                  </View>
                  <Text
                    style={[
                      styles.monoSmall,
                      { color: colors.ochreText, fontFamily: theme.typography.mono.fontFamily, marginRight: 10 },
                    ]}
                  >
                    {exam.daysLeft < 0 ? 'Done' : exam.daysLeft === 0 ? 'Today' : `${exam.daysLeft}d`}
                  </Text>
                  <TouchableOpacity onPress={() => deleteExamGoal(exam.id)}>
                    <Text style={[styles.caption, { color: colors.textMuted }]}>Remove</Text>
                  </TouchableOpacity>
                </View>
              ))}

              <View style={[styles.inlineAddRow, { marginTop: 10 }]}>
                <TextInput
                  value={newExamTitle}
                  onChangeText={setNewExamTitle}
                  placeholder="Exam name (e.g. Calculus)"
                  placeholderTextColor={colors.textMuted}
                  style={[
                    styles.input,
                    { flex: 2, backgroundColor: colors.surfaceAlt, borderColor: colors.border, color: colors.textPrimary },
                  ]}
                />
                <TextInput
                  value={newExamDaysFromNow}
                  onChangeText={setNewExamDaysFromNow}
                  placeholder="Days"
                  keyboardType="number-pad"
                  placeholderTextColor={colors.textMuted}
                  style={[
                    styles.input,
                    { width: 64, textAlign: 'center', backgroundColor: colors.surfaceAlt, borderColor: colors.border, color: colors.textPrimary },
                  ]}
                />
                <Button title="Add" size="sm" variant="secondary" onPress={handleAddExam} />
              </View>
            </Card>
          </>
        )}
      </ScrollView>

      {/* Single Modal for Wake-Up Alarm Builder OR Inline Camera QR/Barcode Scanner (M1 Fixed!) */}
      <Modal
        visible={showAlarmModal}
        animationType="slide"
        onRequestClose={() => {
          if (showQrRegisterScanner) {
            setShowQrRegisterScanner(false);
          } else {
            setShowAlarmModal(false);
          }
        }}
      >
        {showQrRegisterScanner ? (
          <View style={[styles.screen, { backgroundColor: '#181917' }]}>
            <CameraView
              style={StyleSheet.absoluteFillObject}
              facing="back"
              barcodeScannerSettings={{
                barcodeTypes: ['qr', 'ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39'],
              }}
              onBarcodeScanned={(result) => {
                if (qrRegisterLockRef.current || !result.data) return;
                qrRegisterLockRef.current = true;
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                setQrTargetValue(result.data);
                if (!qrTargetLabel.trim()) {
                  setQrTargetLabel('Registered QR / Barcode');
                }
                setShowQrRegisterScanner(false);
              }}
            />
            <View style={styles.scannerOverlay}>
              <Text style={styles.scannerTitle}>Point at any QR code or barcode</Text>
              <View style={styles.scannerFrame} />
              <Button
                title="Back to Alarm Setup"
                onPress={() => setShowQrRegisterScanner(false)}
                variant="secondary"
              />
            </View>
          </View>
        ) : (
          <View style={[styles.screen, { backgroundColor: colors.background }]}>
            <Header
              title="New Wake-Up Alarm"
              subtitle="Choose time & unstoppable dismiss mission"
              rightAction={
                <Button title="Cancel" onPress={() => setShowAlarmModal(false)} variant="ghost" size="sm" />
              }
            />
            <ScrollView
              contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 36 }}
              keyboardShouldPersistTaps="handled"
            >
              {/* Time Steppers */}
              <Card padding="md" style={styles.gap}>
                <Text style={[styles.caption, { color: colors.textSecondary, marginBottom: 10 }]}>Alarm Time</Text>
                <View style={styles.timePickerRow}>
                  <View style={styles.timeUnit}>
                    <Button title="+" size="sm" variant="secondary" onPress={() => setAlarmHour((h) => (h + 1) % 24)} />
                    <Text style={[styles.bigTimer, { fontSize: 32, color: colors.textPrimary, fontFamily: theme.typography.mono.fontFamily, marginVertical: 6 }]}>
                      {String(alarmHour).padStart(2, '0')}
                    </Text>
                    <Button title="−" size="sm" variant="secondary" onPress={() => setAlarmHour((h) => (h + 23) % 24)} />
                  </View>
                  <Text style={[styles.bigTimer, { fontSize: 32, color: colors.textPrimary }]}>:</Text>
                  <View style={styles.timeUnit}>
                    <Button title="+" size="sm" variant="secondary" onPress={() => setAlarmMinute((m) => (m + 5) % 60)} />
                    <Text style={[styles.bigTimer, { fontSize: 32, color: colors.textPrimary, fontFamily: theme.typography.mono.fontFamily, marginVertical: 6 }]}>
                      {String(alarmMinute).padStart(2, '0')}
                    </Text>
                    <Button title="−" size="sm" variant="secondary" onPress={() => setAlarmMinute((m) => (m + 55) % 60)} />
                  </View>
                  <Text style={[styles.monoSmall, { color: colors.ochreText, marginLeft: 8 }]}>
                    {formatAlarmTime(alarmHour, alarmMinute)}
                  </Text>
                </View>

                <TextInput
                  value={alarmLabel}
                  onChangeText={setAlarmLabel}
                  placeholder="Label (e.g. 6:30 AM Revision)"
                  placeholderTextColor={colors.textMuted}
                  style={[styles.input, { marginTop: 14, backgroundColor: colors.surfaceAlt, borderColor: colors.border, color: colors.textPrimary }]}
                />

                <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 14, marginBottom: 8 }]}>Repeat days</Text>
                <View style={styles.weekdaysRow}>
                  {DAY_CHIPS.map((d) => {
                    const on = alarmDays.includes(d.id);
                    return (
                      <TouchableOpacity
                        key={d.id}
                        onPress={() =>
                          setAlarmDays((prev) =>
                            prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id].sort()
                          )
                        }
                        style={[
                          styles.dayCircle,
                          { backgroundColor: on ? colors.primary : colors.surfaceAlt, borderColor: on ? colors.primary : colors.border },
                        ]}
                      >
                        <Text style={{ color: on ? colors.primaryOnFill : colors.textSecondary, fontSize: 12, fontWeight: '600' }}>
                          {d.short}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </Card>

              {/* Dismiss Mission Selector */}
              <Card header="Dismiss Mission" padding="md" style={styles.gap}>
                <View style={[styles.pillsRow, { marginBottom: 14 }]}>
                  {[
                    { id: 'math', label: 'Math' },
                    { id: 'typing', label: 'Type Sentence' },
                    { id: 'qr', label: 'Scan QR / Barcode' },
                  ].map((m) => {
                    const sel = missionType === m.id;
                    return (
                      <TouchableOpacity
                        key={m.id}
                        onPress={() => setMissionType(m.id as AlarmMissionType)}
                        style={[
                          styles.chip,
                          { flex: 1, backgroundColor: sel ? colors.primary : colors.surfaceAlt },
                        ]}
                      >
                        <Text style={{ color: sel ? colors.primaryOnFill : colors.textPrimary, fontSize: 12, fontWeight: '600' }}>
                          {m.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {missionType === 'math' && (
                  <View style={{ gap: 10 }}>
                    <View style={styles.pillsRow}>
                      {(['easy', 'medium', 'hard'] as MathDifficulty[]).map((diff) => {
                        const sel = mathDifficulty === diff;
                        return (
                          <TouchableOpacity
                            key={diff}
                            onPress={() => setMathDifficulty(diff)}
                            style={[
                              styles.chip,
                              {
                                flex: 1,
                                backgroundColor: sel ? colors.primary : colors.surfaceAlt,
                                borderWidth: 1,
                                borderColor: sel ? colors.primary : colors.border,
                              },
                            ]}
                          >
                            <Text
                              style={{
                                color: sel ? colors.primaryOnFill : colors.textPrimary,
                                fontSize: 12,
                                fontWeight: '600',
                              }}
                            >
                              {diff.toUpperCase()}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    <View style={styles.rowBetween}>
                      <Text style={[styles.bodySmall, { color: colors.textSecondary }]}>
                        Problems to solve: {mathCount}
                      </Text>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <Button title="−" size="sm" variant="secondary" onPress={() => setMathCount((c) => Math.max(1, c - 1))} />
                        <Button title="+" size="sm" variant="secondary" onPress={() => setMathCount((c) => Math.min(5, c + 1))} />
                      </View>
                    </View>
                  </View>
                )}

                {missionType === 'typing' && (
                  <View style={{ gap: 8 }}>
                    <Text style={[styles.caption, { color: colors.textSecondary }]}>
                      Exact wake-up sentence to type (paste disabled):
                    </Text>
                    <TextInput
                      value={typingPhrase}
                      onChangeText={setTypingPhrase}
                      multiline
                      style={[styles.input, { minHeight: 68, backgroundColor: colors.surfaceAlt, borderColor: colors.border, color: colors.textPrimary }]}
                    />
                  </View>
                )}

                {missionType === 'qr' && (
                  <View style={{ gap: 10 }}>
                    <Text style={[styles.bodySmall, { color: colors.textSecondary }]}>
                      Scan any barcode or QR code placed away from your bed (like a textbook cover, toothpaste tube, or study desk card).
                    </Text>
                    <TextInput
                      value={qrTargetLabel}
                      onChangeText={setQrTargetLabel}
                      placeholder="Item name (e.g. Desk Textbook Barcode)"
                      placeholderTextColor={colors.textMuted}
                      style={[styles.input, { backgroundColor: colors.surfaceAlt, borderColor: colors.border, color: colors.textPrimary }]}
                    />
                    <Button
                      title={qrTargetValue ? 'Re-Scan QR / Barcode' : 'Scan QR / Barcode Now'}
                      onPress={handleOpenQrRegister}
                      variant="secondary"
                      icon={<QrCodeIcon size={17} color={colors.textPrimary} />}
                    />
                    {qrTargetValue ? (
                      <Text style={[styles.caption, { color: colors.success }]}>
                        Code registered successfully. (An 8-problem hard math backup is built in if you travel away from this item.)
                      </Text>
                    ) : null}
                  </View>
                )}
              </Card>

              <Button
                title="Save Wake-Up Alarm"
                onPress={handleSaveNewAlarm}
                variant="primary"
                size="lg"
                fullWidth
                icon={<BellIcon size={18} color={colors.primaryOnFill} />}
              />
            </ScrollView>
          </View>
        )}
      </Modal>

      <BottomNav />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingBottom: 28 },
  segmentWrap: { paddingHorizontal: 20, marginBottom: 14 },
  segmentBar: {
    flexDirection: 'row',
    borderRadius: 10,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  segmentText: { fontSize: 12 },
  gap: { marginBottom: 14 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  flex1: { flex: 1 },
  cardTitle: { fontSize: 16, lineHeight: 21 },
  bodyMedium: { fontSize: 14, fontWeight: '600' },
  bodySmall: { fontSize: 13, lineHeight: 19 },
  caption: { fontSize: 12, lineHeight: 16 },
  monoSmall: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  bigTimer: {
    fontSize: 48,
    fontWeight: '700',
    marginVertical: 14,
    fontVariant: ['tabular-nums'],
  },
  alarmTimeText: { fontSize: 26, fontWeight: '700', fontVariant: ['tabular-nums'] },
  pillBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  pillBadgeText: { fontSize: 11, fontWeight: '600' },
  pillsRow: { flexDirection: 'row', gap: 8 },
  chip: {
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  habitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  checkBox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineAddRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  timePickerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  timeUnit: { alignItems: 'center' },
  weekdaysRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  dayCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scannerOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 64,
    paddingHorizontal: 24,
    backgroundColor: 'rgba(24,25,23,0.45)',
  },
  scannerTitle: { color: '#F8F4E9', fontSize: 18, fontWeight: '700', textAlign: 'center' },
  scannerFrame: {
    width: 230,
    height: 230,
    borderWidth: 2,
    borderColor: '#74BA91',
    borderRadius: 16,
  },
});
