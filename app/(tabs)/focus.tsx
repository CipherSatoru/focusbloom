import React, { useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Alert,
  Modal,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useTheme } from '@/theme/ThemeProvider';
import { Header } from '@/components/Header';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { TimeDurationPicker } from '@/components/ui/TimeDurationPicker';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import {
  ClockIcon,
  BellIcon,
  BookIcon,
  CheckIcon,
  PlusIcon,
  QrCodeIcon,
  ChevronDownIcon,
  TrashIcon,
} from '@/components/icons/Icons';
import { useStore } from '@/store';
import type { AlarmDifficulty, AlarmMissionType, WakeAlarm } from '@/types';
import {
  configureStudyPing,
  deleteStudentAlarm,
  endFocusSessionEarly,
  openExactAlarmSettings,
  respondToStudyPing,
  saveStudentAlarm,
  startFocusSessionSeconds,
  testRingStudentAlarm,
} from '@/native/FocusNative';
import {
  daysUntilIsoDate,
  estimateFocusSessionXp,
  formatCountdownClock,
  formatTime12h,
} from '@/utils/progression';

const WEEKDAYS = [
  { id: 1, short: 'S' },
  { id: 2, short: 'M' },
  { id: 3, short: 'T' },
  { id: 4, short: 'W' },
  { id: 5, short: 'T' },
  { id: 6, short: 'F' },
  { id: 7, short: 'S' },
];

export default function FocusScreen() {
  const { colors, theme } = useTheme();
  const insets = useSafeAreaInsets();
  const snapshot = useStore((s) => s.snapshot);
  const alarms = useStore((s) => s.alarms);
  const studyPing = useStore((s) => s.studyPing);
  const canScheduleExactAlarms = useStore((s) => s.canScheduleExactAlarms);
  const habits = useStore((s) => s.habits);
  const examCountdowns = useStore((s) => s.examCountdowns);
  const hydrateFromNative = useStore((s) => s.hydrateFromNative);
  const refreshAlarmsAndStudentState = useStore((s) => s.refreshAlarmsAndStudentState);
  const addHabit = useStore((s) => s.addHabit);
  const deleteHabit = useStore((s) => s.deleteHabit);
  const toggleHabitToday = useStore((s) => s.toggleHabitToday);
  const addExamCountdown = useStore((s) => s.addExamCountdown);
  const deleteExamCountdown = useStore((s) => s.deleteExamCountdown);

  const [segment, setSegment] = useState<'focus' | 'alarms' | 'habits'>('focus');

  // Focus Timer (Type or Roll Hours : Minutes : Seconds)
  const [focusHours, setFocusHours] = useState(0);
  const [focusMinutes, setFocusMinutes] = useState(45);
  const [focusSeconds, setFocusSeconds] = useState(0);
  const [strictFocus, setStrictFocus] = useState(true);
  const [startingFocus, setStartingFocus] = useState(false);

  // Collapsible Stay-Awake Ping
  const [pingExpanded, setPingExpanded] = useState(studyPing.enabled);
  const [pingCodeInput, setPingCodeInput] = useState('');

  // Alarm Editor Modal (single modal with inline QR scanner)
  const [alarmModalOpen, setAlarmModalOpen] = useState(false);
  const [editingAlarmId, setEditingAlarmId] = useState<string | null>(null);
  const [alarmLabel, setAlarmLabel] = useState('Morning Wake-Up');
  const [alarmHour, setAlarmHour] = useState(6);
  const [alarmMinute, setAlarmMinute] = useState(30);
  const [alarmDays, setAlarmDays] = useState<number[]>([2, 3, 4, 5, 6]);
  const [alarmMission, setAlarmMission] = useState<'math' | 'typing' | 'qr'>('math');
  const [alarmDifficulty, setAlarmDifficulty] = useState<AlarmDifficulty>('medium');
  const [alarmMissionCount, setAlarmMissionCount] = useState(3);
  const [alarmTypingPhrase, setAlarmTypingPhrase] = useState('I am awake and ready to study');
  const [alarmQrValue, setAlarmQrValue] = useState('');
  const [alarmQrLabel, setAlarmQrLabel] = useState('Desk or bathroom QR code');
  const [alarmEscalate, setAlarmEscalate] = useState(true);
  const [inlineQrMode, setInlineQrMode] = useState(false);
  const qrRegisterLockRef = useRef(false);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();

  // Habits & Exams
  const [habitInput, setHabitInput] = useState('');
  const [examTitle, setExamTitle] = useState('');
  const [examDate, setExamDate] = useState('');

  const activeSession = snapshot.activeFocusSession;
  const todayKey = snapshot.logicalDayKey || new Date().toISOString().slice(0, 10);
  const studyPingLocked = Boolean(activeSession?.strict && studyPing.enabled);

  const sessionProgress = useMemo(() => {
    if (!activeSession || activeSession.targetDurationSeconds <= 0) return 0;
    return Math.max(
      0,
      Math.min(
        1,
        (activeSession.targetDurationSeconds - activeSession.remainingSeconds) /
          activeSession.targetDurationSeconds
      )
    );
  }, [activeSession]);

  const handleStartFocus = async () => {
    const totalSec = focusHours * 3600 + focusMinutes * 60 + focusSeconds;
    if (totalSec < 30) {
      Alert.alert('Duration too short', 'Set at least 30 seconds for a Focus Session.');
      return;
    }
    setStartingFocus(true);
    try {
      await startFocusSessionSeconds(totalSec, strictFocus);
      await hydrateFromNative();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    } finally {
      setStartingFocus(false);
    }
  };

  const handleEndFocus = () => {
    const willPenalize = Boolean(
      activeSession &&
        activeSession.targetDurationSeconds >= 300 &&
        activeSession.remainingSeconds > 30
    );
    Alert.alert(
      'End Focus Session Early?',
      willPenalize
        ? 'Stopping early forfeits this session’s XP and deducts −65 XP (Broken Focus penalty). Stay locked in to protect your level.'
        : 'Stopping early forfeits any XP for this session. Are you sure you want to end it now?',
      [
        { text: 'Keep Studying', style: 'cancel' },
        {
          text: willPenalize ? 'Quit (−65 XP)' : 'End Session',
          style: 'destructive',
          onPress: async () => {
            const res = await endFocusSessionEarly();
            if (!res.success) {
              Alert.alert('Strict Focus Active', res.message);
            } else {
              await hydrateFromNative();
            }
          },
        },
      ]
    );
  };

  const handleUpdatePing = async (enabled: boolean, intervalMins: number) => {
    const clampedMins = Math.max(5, Math.min(120, intervalMins));
    const prevPing = useStore.getState().studyPing;
    useStore.setState((s) => ({
      studyPing: { ...s.studyPing, enabled, intervalMinutes: clampedMins },
    }));
    const res = await configureStudyPing(enabled, clampedMins);
    if (!res.success) {
      useStore.setState({ studyPing: prevPing });
      Alert.alert('Study Check-In Locked', res.message);
      return;
    }
    refreshAlarmsAndStudentState().catch(() => {});
  };

  const handleVerifyPing = async () => {
    const res = await respondToStudyPing(pingCodeInput);
    if (!res.success) {
      Alert.alert('Code did not match', res.message);
      return;
    }
    setPingCodeInput('');
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    await hydrateFromNative();
  };

  const openNewAlarm = () => {
    setEditingAlarmId(null);
    setAlarmLabel('Morning Wake-Up');
    setAlarmHour(6);
    setAlarmMinute(30);
    setAlarmDays([2, 3, 4, 5, 6]);
    setAlarmMission('math');
    setAlarmDifficulty('medium');
    setAlarmMissionCount(3);
    setAlarmTypingPhrase('I am awake and ready to study');
    setAlarmQrValue('');
    setAlarmQrLabel('Desk or bathroom QR code');
    setAlarmEscalate(true);
    setInlineQrMode(false);
    qrRegisterLockRef.current = false;
    setAlarmModalOpen(true);
  };

  const openEditAlarm = (alarm: WakeAlarm) => {
    setEditingAlarmId(alarm.id);
    setAlarmLabel(alarm.label);
    setAlarmHour(alarm.hour);
    setAlarmMinute(alarm.minute);
    setAlarmDays(alarm.daysOfWeek);
    setAlarmMission(alarm.missionType);
    setAlarmDifficulty(alarm.mathDifficulty);
    setAlarmMissionCount(alarm.mathCount);
    setAlarmTypingPhrase(alarm.typingPhrase || 'I am awake and ready to study');
    setAlarmQrValue(alarm.qrTargetValue);
    setAlarmQrLabel(alarm.qrTargetLabel || 'Saved QR / Barcode');
    setAlarmEscalate(alarm.escalatingVolume);
    setInlineQrMode(false);
    qrRegisterLockRef.current = false;
    setAlarmModalOpen(true);
  };

  const handleSaveAlarm = async () => {
    if (alarmMission === 'qr' && !alarmQrValue.trim()) {
      Alert.alert('Register a QR or Barcode', 'Tap "Scan" to register the item you will scan to wake up.');
      return;
    }
    const payload: WakeAlarm = {
      id: editingAlarmId || `alarm-${Date.now()}`,
      label: alarmLabel.trim() || 'Wake-Up Alarm',
      hour: alarmHour,
      minute: alarmMinute,
      daysOfWeek: alarmDays,
      enabled: true,
      missionType: alarmMission,
      mathDifficulty: alarmDifficulty,
      mathCount: alarmMissionCount,
      typingPhrase: alarmTypingPhrase.trim() || 'I am awake and ready to study',
      qrTargetValue: alarmQrValue.trim(),
      qrTargetLabel: alarmQrLabel.trim() || 'Registered QR / Barcode',
      escalatingVolume: alarmEscalate,
      startVolumePercent: 45,
    };
    const res = await saveStudentAlarm(payload);
    if (!res.success) {
      Alert.alert('Could not save alarm', res.message);
      return;
    }
    setAlarmModalOpen(false);
    await refreshAlarmsAndStudentState();
  };

  const openQrScannerInline = async () => {
    if (!cameraPermission?.granted) {
      const granted = await requestCameraPermission();
      if (!granted.granted) {
        Alert.alert('Camera Needed', 'Allow camera access to scan a QR code or product barcode.');
        return;
      }
    }
    qrRegisterLockRef.current = false;
    setInlineQrMode(true);
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Header
        title="Focus"
        subtitle={
          activeSession
            ? `Session running · ${formatCountdownClock(activeSession.remainingSeconds)}`
            : 'Study sessions, wake-up missions & habits'
        }
        menuItems={[
          {
            id: 'new-alarm',
            label: 'New Wake-Up Alarm',
            subtitle: 'Math, typing, or QR scanner mission',
            onPress: () => {
              setSegment('alarms');
              openNewAlarm();
            },
          },
          {
            id: 'toggle-ping',
            label: 'Study Check-In Settings',
            subtitle: studyPing.enabled ? `Every ${studyPing.intervalMinutes} min` : 'Currently off',
            onPress: () => {
              setSegment('focus');
              setPingExpanded(true);
            },
          },
        ]}
      />

      {/* Clean Material 3 Segmented Tab Pill */}
      <View style={styles.segmentWrap}>
        <View style={[styles.segmentBar, { backgroundColor: colors.surface }]}>
          {[
            { id: 'focus' as const, label: 'Study Timer' },
            { id: 'alarms' as const, label: `Alarms (${alarms.length})` },
            { id: 'habits' as const, label: 'Habits & Exams' },
          ].map((s) => {
            const active = segment === s.id;
            return (
              <TouchableOpacity
                key={s.id}
                onPress={() => {
                  Haptics.selectionAsync().catch(() => {});
                  setSegment(s.id);
                }}
                style={[
                  styles.segmentBtn,
                  active && { backgroundColor: colors.primary },
                ]}
              >
                <Text
                  style={[
                    styles.segmentText,
                    { color: active ? colors.onPrimary : colors.textSecondary },
                  ]}
                >
                  {s.label}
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
        {/* Active Stay-Awake Check-In Challenge (visible across all segments!) */}
        {studyPing.challengePending && (
          <Card variant="danger" padding="md" style={styles.gap}>
            <Text style={[styles.cardTitle, { color: colors.dangerText }]}>
              Stay-Awake Check-In Required
            </Text>
            <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 3 }]}>
              Type this code before the 60s timer ends or the study reminder alarm will ring:
            </Text>
            <Text
              style={[
                styles.pingCode,
                { color: colors.textPrimary, fontFamily: theme.typography.mono.fontFamily },
              ]}
            >
              {studyPing.activeChallengeCode}
            </Text>
            <View style={styles.inputRow}>
              <TextInput
                value={pingCodeInput}
                onChangeText={(t) => setPingCodeInput(t.toUpperCase())}
                placeholder="Enter code"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="characters"
                style={[
                  styles.input,
                  { backgroundColor: colors.background, color: colors.textPrimary },
                ]}
              />
              <Button title="Confirm" size="sm" onPress={handleVerifyPing} />
            </View>
          </Card>
        )}

        {/* SEGMENT 1: FOCUS TIMER & STAY-AWAKE PING */}
        {segment === 'focus' && (
          <>
            {activeSession ? (
              <Card variant="accent" padding="lg" style={styles.gap}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.cardTitle, { color: colors.primaryText }]}>
                    {activeSession.strict ? 'Strict Focus Session' : 'Focus Session'}
                  </Text>
                  <ClockIcon size={18} color={colors.primaryText} />
                </View>
                <Text
                  style={[
                    styles.bigClock,
                    { color: colors.textPrimary, fontFamily: theme.typography.mono.fontFamily },
                  ]}
                >
                  {formatCountdownClock(activeSession.remainingSeconds)}
                </Text>
                <ProgressBar progress={sessionProgress} height={9} color={colors.primary} />
                <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 10 }]}>
                  Selected distractions stay paused until this timer finishes.
                </Text>
                {!activeSession.strict && (
                  <Button
                    title="End Session Early"
                    variant="outline"
                    onPress={handleEndFocus}
                    fullWidth
                    style={{ marginTop: 14 }}
                  />
                )}
              </Card>
            ) : (
              <Card padding="lg" style={styles.gap}>
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                  Set Focus Duration
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 3, marginBottom: 14 }]}>
                  Tap any number to type exact hours, minutes, or seconds—or use presets below.
                </Text>

                {/* Pomodoro / Study quick presets */}
                <View style={[styles.chipsRow, { marginBottom: 14 }]}>
                  {[
                    { label: '25m Pomodoro', h: 0, m: 25, s: 0 },
                    { label: '45m Study', h: 0, m: 45, s: 0 },
                    { label: '1h Deep', h: 1, m: 0, s: 0 },
                    { label: '90m Exam', h: 1, m: 30, s: 0 },
                  ].map((p) => (
                    <TouchableOpacity
                      key={p.label}
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        setFocusHours(p.h);
                        setFocusMinutes(p.m);
                        setFocusSeconds(p.s);
                      }}
                      style={[
                        styles.chip,
                        {
                          backgroundColor:
                            focusHours === p.h && focusMinutes === p.m && focusSeconds === p.s
                              ? colors.primary
                              : colors.surfaceAlt,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          {
                            color:
                              focusHours === p.h && focusMinutes === p.m && focusSeconds === p.s
                                ? colors.onPrimary
                                : colors.textPrimary,
                          },
                        ]}
                      >
                        {p.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <TimeDurationPicker
                  fields={[
                    { key: 'hours', label: 'Hours', value: focusHours, min: 0, max: 12 },
                    { key: 'minutes', label: 'Minutes', value: focusMinutes, min: 0, max: 59 },
                    { key: 'seconds', label: 'Seconds', value: focusSeconds, min: 0, max: 59, step: 10 },
                  ]}
                  onChange={(k, v) => {
                    if (k === 'hours') setFocusHours(v);
                    if (k === 'minutes') setFocusMinutes(v);
                    if (k === 'seconds') setFocusSeconds(v);
                  }}
                />

                <View style={[styles.rowBetween, { marginTop: 16, marginBottom: 12 }]}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                      Strict Mode (No Cancel · +35% XP)
                    </Text>
                    <Text style={[styles.caption, { color: colors.textSecondary }]}>
                      Cannot end early. 45m+ Strict sessions also earn +1 Gold Coin (max 1/day).
                    </Text>
                  </View>
                  <ToggleSwitch
                    value={strictFocus}
                    onValueChange={setStrictFocus}
                    accessibilityLabel="Strict Mode (No Cancel)"
                  />
                </View>

                {(() => {
                  const totalMins = Math.floor((focusHours * 3600 + focusMinutes * 60 + focusSeconds) / 60);
                  const estXp = estimateFocusSessionXp(totalMins, strictFocus);
                  const earnsCoin = strictFocus && totalMins >= 45;
                  return (
                    <View
                      style={{
                        borderRadius: 12,
                        paddingHorizontal: 12,
                        paddingVertical: 9,
                        marginBottom: 14,
                        backgroundColor: strictFocus ? colors.primarySoft : colors.surfaceAlt,
                      }}
                    >
                      <Text
                        style={[
                          styles.caption,
                          {
                            color: strictFocus ? colors.primaryText : colors.textSecondary,
                            fontWeight: '600',
                          },
                        ]}
                      >
                        {totalMins < 5
                          ? 'Set 5+ minutes to earn Focus XP (45m+ Strict earns +1 Gold Coin).'
                          : strictFocus
                            ? `Projected reward: +${estXp} XP (+35% Strict bonus)${earnsCoin ? ' · +1 Gold Coin' : ''}`
                            : `Projected reward: +${estXp} XP · Quitting early deducts −65 XP`}
                      </Text>
                    </View>
                  );
                })()}

                <Button
                  title="Start Focus Session"
                  loading={startingFocus}
                  onPress={handleStartFocus}
                  fullWidth
                  size="lg"
                />
              </Card>
            )}

            {/* Collapsible Stay-Awake Study Check-In */}
            <TouchableOpacity
              onPress={() => setPingExpanded((v) => !v)}
              activeOpacity={0.75}
              style={[styles.accordionHeader, { backgroundColor: colors.surface }]}
            >
              <BellIcon size={18} color={colors.primaryText} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                  Study Stay-Awake Check-In
                </Text>
                <Text style={[styles.microSub, { color: colors.textMuted }]}>
                  {studyPing.enabled
                    ? `Active · Pings every ${studyPing.intervalMinutes} min during Study Mode`
                    : 'Off · Tap to enable periodic stay-awake check-ins'}
                </Text>
              </View>
              <View style={{ transform: [{ rotate: pingExpanded ? '180deg' : '0deg' }] }}>
                <ChevronDownIcon size={18} color={colors.textMuted} />
              </View>
            </TouchableOpacity>

            {pingExpanded && (
              <Card padding="md" style={styles.accordionBody}>
                <View style={[styles.rowBetween, { marginBottom: 12 }]}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                      Enable periodic check-in ping
                    </Text>
                    <Text style={[styles.caption, { color: colors.textSecondary }]}>
                      Prompts a 5-character code while studying. Answer on time for +20 XP; ignore for 60s and an alarm rings (−75 XP).
                    </Text>
                  </View>
                  <ToggleSwitch
                    value={studyPing.enabled}
                    disabled={studyPingLocked}
                    onValueChange={(v) => handleUpdatePing(v, studyPing.intervalMinutes)}
                    accessibilityLabel="Enable periodic check-in ping"
                  />
                </View>

                <TimeDurationPicker
                  compact
                  disabled={studyPingLocked}
                  fields={[
                    {
                      key: 'minutes',
                      label: 'Ping every (min)',
                      value: studyPing.intervalMinutes,
                      min: 5,
                      max: 90,
                      step: 5,
                    },
                  ]}
                  onChange={(_, v) => handleUpdatePing(studyPing.enabled, v)}
                />
              </Card>
            )}
          </>
        )}

        {/* SEGMENT 2: UNSTOPPABLE WAKE-UP ALARMS */}
        {segment === 'alarms' && (
          <>
            {!canScheduleExactAlarms && (
              <Card variant="danger" padding="md" style={styles.gap}>
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={[styles.cardTitle, { color: colors.dangerText }]}>
                      Exact Alarms Permission Needed
                    </Text>
                    <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                      Allow Alarms & Reminders so wake-up alarms ring right on time.
                    </Text>
                  </View>
                  <Button title="Allow" size="sm" onPress={() => openExactAlarmSettings()} />
                </View>
              </Card>
            )}

            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
                Wake-Up Mission Alarms
              </Text>
              <TouchableOpacity
                onPress={openNewAlarm}
                style={[styles.addBtn, { backgroundColor: colors.primarySoft }]}
              >
                <PlusIcon size={14} color={colors.primaryText} />
                <Text style={[styles.addBtnText, { color: colors.primaryText }]}>New Alarm</Text>
              </TouchableOpacity>
            </View>

            <Card variant="subtle" padding="sm" style={styles.gap}>
              <Text style={[styles.microSub, { color: colors.textSecondary, paddingHorizontal: 4 }]}>
                Complete within 5m for +65 XP. Unanswered alarms auto-snooze 5m / ring 1m for 30m (−75 XP), then stop (−200 XP & streak reset).
              </Text>
            </Card>

            {alarms.length === 0 ? (
              <Card padding="lg" style={styles.gap}>
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                  No unstoppable alarms yet
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 4 }]}>
                  Requires Math, Typing, or scanning a QR code to turn off—with escalating volume and reboot survival.
                </Text>
                <Button
                  title="Create Wake-Up Alarm"
                  onPress={openNewAlarm}
                  fullWidth
                  style={{ marginTop: 14 }}
                />
              </Card>
            ) : (
              alarms.map((alarm) => (
                <Card key={alarm.id} padding="md" style={styles.gap}>
                  <View style={styles.rowBetween}>
                    <TouchableOpacity onPress={() => openEditAlarm(alarm)} style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.alarmTime,
                          { color: colors.textPrimary, fontFamily: theme.typography.mono.fontFamily },
                        ]}
                      >
                        {formatTime12h(alarm.hour, alarm.minute)}
                      </Text>
                      <Text style={[styles.bodyMedium, { color: colors.textSecondary }]}>
                        {alarm.label}
                      </Text>
                      <Text style={[styles.microSub, { color: colors.textMuted }]}>
                        Mission: {alarm.missionType.toUpperCase()} ·{' '}
                        {alarm.escalatingVolume ? 'Escalating vol' : 'Steady vol'} · Anti power-off
                      </Text>
                    </TouchableOpacity>
                    <ToggleSwitch
                      value={alarm.enabled}
                      accessibilityLabel={`Toggle alarm ${alarm.label}`}
                      onValueChange={async (v) => {
                        const prevAlarms = useStore.getState().alarms;
                        useStore.setState((s) => ({
                          alarms: s.alarms.map((a) =>
                            a.id === alarm.id ? { ...a, enabled: v } : a
                          ),
                        }));
                        const res = await saveStudentAlarm({ ...alarm, enabled: v });
                        if (!res.success) {
                          useStore.setState({ alarms: prevAlarms });
                          Alert.alert('Alarm Notice', res.message);
                          return;
                        }
                        refreshAlarmsAndStudentState().catch(() => {});
                      }}
                    />
                  </View>

                  <View style={[styles.rowStart, { marginTop: 12, gap: 8 }]}>
                    <Button
                      title="Edit"
                      size="sm"
                      variant="secondary"
                      onPress={() => openEditAlarm(alarm)}
                    />
                    <Button
                      title="Test Ring"
                      size="sm"
                      variant="outline"
                      onPress={async () => {
                        await testRingStudentAlarm(alarm.id);
                        await refreshAlarmsAndStudentState();
                      }}
                    />
                    <Button
                      title="Delete"
                      size="sm"
                      variant="ghost"
                      onPress={async () => {
                        await deleteStudentAlarm(alarm.id);
                        await refreshAlarmsAndStudentState();
                      }}
                    />
                  </View>
                </Card>
              ))
            )}
          </>
        )}

        {/* SEGMENT 3: HABITS & EXAM COUNTDOWNS */}
        {segment === 'habits' && (
          <>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 10 }]}>
              Daily Habits (+25 XP each)
            </Text>
            <Card padding="sm" style={styles.gap}>
              {habits.map((h, idx) => {
                const done = h.completedDates.includes(todayKey);
                return (
                  <TouchableOpacity
                    key={h.id}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      toggleHabitToday(h.id);
                    }}
                    onLongPress={() =>
                      Alert.alert('Remove Habit', `Delete "${h.name}"?`, [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Delete', style: 'destructive', onPress: () => deleteHabit(h.id) },
                      ])
                    }
                    style={[
                      styles.habitRow,
                      idx > 0 && {
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: colors.border,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.checkCircle,
                        {
                          backgroundColor: done ? colors.primary : colors.surfaceAlt,
                        },
                      ]}
                    >
                      {done && <CheckIcon size={14} color={colors.onPrimary} />}
                    </View>
                    <Text
                      style={[
                        styles.bodyMedium,
                        {
                          color: done ? colors.textMuted : colors.textPrimary,
                          textDecorationLine: done ? 'line-through' : 'none',
                          flex: 1,
                        },
                      ]}
                    >
                      {h.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}

              <View style={[styles.inputRow, { paddingHorizontal: 6, paddingTop: 10 }]}>
                <TextInput
                  value={habitInput}
                  onChangeText={setHabitInput}
                  placeholder="Add a daily habit..."
                  placeholderTextColor={colors.textMuted}
                  onSubmitEditing={() => {
                    addHabit(habitInput);
                    setHabitInput('');
                  }}
                  style={[
                    styles.input,
                    { backgroundColor: colors.surfaceAlt, color: colors.textPrimary },
                  ]}
                />
                <Button
                  title="Add"
                  size="sm"
                  onPress={() => {
                    addHabit(habitInput);
                    setHabitInput('');
                  }}
                />
              </View>
            </Card>

            <Text style={[styles.sectionTitle, { color: colors.textPrimary, marginBottom: 10 }]}>
              Exam & Goal Countdowns
            </Text>
            <Card padding="md" style={styles.gap}>
              {examCountdowns.map((ex, idx) => {
                const days = daysUntilIsoDate(ex.dateIso);
                return (
                  <View
                    key={ex.id}
                    style={[
                      styles.rowBetween,
                      { paddingVertical: 8 },
                      idx > 0 && {
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: colors.border,
                      },
                    ]}
                  >
                    <View style={[styles.rowStart, { flex: 1, marginRight: 8 }]}>
                      <BookIcon size={16} color={colors.primaryText} />
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                          {ex.title}
                        </Text>
                        <Text style={[styles.microSub, { color: colors.textMuted }]}>
                          {ex.dateIso}
                        </Text>
                      </View>
                    </View>
                    <View style={styles.rowStart}>
                      <Text style={[styles.examBadge, { color: colors.primaryText }]}>
                        {days <= 0 ? 'Today' : `${days}d left`}
                      </Text>
                      <TouchableOpacity
                        accessibilityLabel={`Delete ${ex.title}`}
                        onPress={() =>
                          Alert.alert('Remove Countdown', `Delete "${ex.title}"?`, [
                            { text: 'Cancel', style: 'cancel' },
                            {
                              text: 'Delete',
                              style: 'destructive',
                              onPress: () => deleteExamCountdown(ex.id),
                            },
                          ])
                        }
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: 15,
                          alignItems: 'center',
                          justifyContent: 'center',
                          backgroundColor: colors.dangerSoft,
                        }}
                      >
                        <TrashIcon size={14} color={colors.dangerText} />
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })}

              <View style={{ gap: 8, marginTop: examCountdowns.length > 0 ? 12 : 0 }}>
                <TextInput
                  value={examTitle}
                  onChangeText={setExamTitle}
                  placeholder="Exam or milestone (e.g. Calculus Final)"
                  placeholderTextColor={colors.textMuted}
                  style={[
                    styles.input,
                    { backgroundColor: colors.surfaceAlt, color: colors.textPrimary },
                  ]}
                />
                <View style={styles.inputRow}>
                  <TextInput
                    value={examDate}
                    onChangeText={setExamDate}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={colors.textMuted}
                    style={[
                      styles.input,
                      { backgroundColor: colors.surfaceAlt, color: colors.textPrimary },
                    ]}
                  />
                  <Button
                    title="Add"
                    size="sm"
                    onPress={() => {
                      if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate.trim())) {
                        Alert.alert('Date format', 'Use YYYY-MM-DD (e.g. 2027-02-15).');
                        return;
                      }
                      addExamCountdown(examTitle, examDate.trim());
                      setExamTitle('');
                      setExamDate('');
                    }}
                  />
                </View>
              </View>
            </Card>
          </>
        )}
      </ScrollView>

      {/* Single-Modal Wake-Up Alarm Editor (with Inline QR Scanner) */}
      <Modal
        visible={alarmModalOpen}
        animationType="slide"
        onRequestClose={() => {
          setInlineQrMode(false);
          setAlarmModalOpen(false);
        }}
      >
        <View
          style={[
            styles.modalFull,
            {
              backgroundColor: colors.background,
              paddingTop: Math.max(insets.top, 16) + 10,
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
        >
          <View style={styles.modalHeader}>
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
              {inlineQrMode
                ? 'Scan Wake-Up QR / Barcode'
                : editingAlarmId
                  ? 'Edit Alarm'
                  : 'New Wake-Up Alarm'}
            </Text>
            <Button
              title={inlineQrMode ? 'Back' : 'Cancel'}
              size="sm"
              variant="ghost"
              onPress={() => {
                if (inlineQrMode) setInlineQrMode(false);
                else setAlarmModalOpen(false);
              }}
            />
          </View>

          {inlineQrMode ? (
            <View style={{ flex: 1, gap: 12 }}>
              <Text style={[styles.caption, { color: colors.textSecondary }]}>
                Point at any QR code or barcode (e.g., toothpaste box, desk book, or printed QR) that you must scan to stop the alarm.
              </Text>
              <View style={styles.cameraFrame}>
                <CameraView
                  style={{ flex: 1 }}
                  facing="back"
                  barcodeScannerSettings={{
                    barcodeTypes: ['qr', 'ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39'],
                  }}
                  onMountError={() => {
                    setInlineQrMode(false);
                    Alert.alert('Camera Error', 'Could not start camera preview. Please try again.');
                  }}
                  onBarcodeScanned={(scan) => {
                    if (qrRegisterLockRef.current || !scan.data) return;
                    qrRegisterLockRef.current = true;
                    setAlarmQrValue(scan.data);
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                    setTimeout(() => setInlineQrMode(false), 80);
                  }}
                />
              </View>
            </View>
          ) : (
            <ScrollView contentContainerStyle={{ paddingBottom: 40, gap: 14 }} showsVerticalScrollIndicator={false}>
              <TextInput
                value={alarmLabel}
                onChangeText={setAlarmLabel}
                placeholder="Alarm label"
                placeholderTextColor={colors.textMuted}
                style={[
                  styles.input,
                  { backgroundColor: colors.surface, color: colors.textPrimary },
                ]}
              />

              {/* Type or Roll Hour & Minute (24h) */}
              <TimeDurationPicker
                fields={[
                  { key: 'hours', label: 'Hour (0–23)', value: alarmHour, min: 0, max: 23 },
                  { key: 'minutes', label: 'Minute (0–59)', value: alarmMinute, min: 0, max: 59 },
                ]}
                onChange={(k, v) => {
                  if (k === 'hours') setAlarmHour(v);
                  if (k === 'minutes') setAlarmMinute(v);
                }}
              />
              <Text style={[styles.caption, { color: colors.primaryText, textAlign: 'center' }]}>
                Rings at {formatTime12h(alarmHour, alarmMinute)}
              </Text>

              {/* Repeat Days */}
              <View style={styles.weekdaysRow}>
                {WEEKDAYS.map((w) => {
                  const on = alarmDays.includes(w.id);
                  return (
                    <TouchableOpacity
                      key={w.id}
                      onPress={() =>
                        setAlarmDays((prev) =>
                          prev.includes(w.id)
                            ? prev.filter((d) => d !== w.id)
                            : [...prev, w.id].sort()
                        )
                      }
                      style={[
                        styles.dayCircle,
                        { backgroundColor: on ? colors.primary : colors.surface },
                      ]}
                    >
                      <Text style={{ color: on ? colors.onPrimary : colors.textSecondary, fontWeight: '600' }}>
                        {w.short}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Mission Type */}
              <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                Wake-Up Mission to Dismiss
              </Text>
              <View style={styles.chipsRow}>
                {(
                  [
                    { id: 'math', label: 'Math Problems' },
                    { id: 'typing', label: 'Type Phrase' },
                    { id: 'qr', label: 'QR / Barcode' },
                  ] as const
                ).map((m) => (
                  <TouchableOpacity
                    key={m.id}
                    onPress={() => setAlarmMission(m.id)}
                    style={[
                      styles.chip,
                      { backgroundColor: alarmMission === m.id ? colors.primary : colors.surface },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        { color: alarmMission === m.id ? colors.onPrimary : colors.textPrimary },
                      ]}
                    >
                      {m.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              {alarmMission === 'typing' && (
                <Card padding="md">
                  <Text style={[styles.bodyMedium, { color: colors.textPrimary, marginBottom: 8 }]}>
                    Wake-up phrase to type (paste disabled)
                  </Text>
                  <TextInput
                    value={alarmTypingPhrase}
                    onChangeText={setAlarmTypingPhrase}
                    placeholder="I am awake and ready to study"
                    placeholderTextColor={colors.textMuted}
                    style={[
                      styles.input,
                      { backgroundColor: colors.surfaceAlt, color: colors.textPrimary },
                    ]}
                  />
                </Card>
              )}

              {alarmMission === 'math' && (
                <View style={{ gap: 10 }}>
                  <View style={styles.chipsRow}>
                    {(['easy', 'medium', 'hard'] as const).map((d) => (
                      <TouchableOpacity
                        key={d}
                        onPress={() => setAlarmDifficulty(d)}
                        style={[
                          styles.chip,
                          { backgroundColor: alarmDifficulty === d ? colors.primarySoft : colors.surface },
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            { color: alarmDifficulty === d ? colors.primaryText : colors.textSecondary },
                          ]}
                        >
                          {d.charAt(0).toUpperCase() + d.slice(1)}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <TimeDurationPicker
                    compact
                    fields={[
                      {
                        key: 'minutes',
                        label: 'Problems count',
                        value: alarmMissionCount,
                        min: 1,
                        max: 8,
                      },
                    ]}
                    onChange={(_, v) => setAlarmMissionCount(v)}
                  />
                </View>
              )}

              {alarmMission === 'qr' && (
                <Card padding="md">
                  <View style={styles.rowBetween}>
                    <View style={styles.rowStart}>
                      <QrCodeIcon size={18} color={colors.primaryText} />
                      <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                        {alarmQrValue ? 'QR / Barcode Registered' : 'No code scanned yet'}
                      </Text>
                    </View>
                    <Button title="Scan" size="sm" onPress={openQrScannerInline} />
                  </View>
                  <TextInput
                    value={alarmQrLabel}
                    onChangeText={setAlarmQrLabel}
                    placeholder="Where is this code? (e.g. Bathroom mirror)"
                    placeholderTextColor={colors.textMuted}
                    style={[
                      styles.input,
                      { backgroundColor: colors.surfaceAlt, color: colors.textPrimary, marginTop: 10 },
                    ]}
                  />
                </Card>
              )}

              <Card padding="md">
                <View style={styles.rowBetween}>
                  <View style={{ flex: 1, marginRight: 10 }}>
                    <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                      Escalate volume if not dismissed
                    </Text>
                    <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                      Power-off menu blocking & automatic restart after phone reboot are always active while ringing.
                    </Text>
                  </View>
                  <ToggleSwitch
                    value={alarmEscalate}
                    onValueChange={setAlarmEscalate}
                    accessibilityLabel="Escalate volume if not dismissed"
                  />
                </View>
              </Card>

              <Button title="Save Wake-Up Alarm" size="lg" onPress={handleSaveAlarm} fullWidth />
            </ScrollView>
          )}
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  segmentWrap: { paddingHorizontal: 16, paddingBottom: 12 },
  segmentBar: {
    flexDirection: 'row',
    borderRadius: 999,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 999,
    alignItems: 'center',
  },
  segmentText: { fontSize: 13, fontWeight: '600' },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingBottom: 36 },
  gap: { marginBottom: 14 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowStart: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardTitle: { fontSize: 15, fontWeight: '600' },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 16, fontWeight: '600' },
  bodyMedium: { fontSize: 14, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18 },
  microSub: { fontSize: 11, marginTop: 2 },
  bigClock: { fontSize: 42, fontWeight: '700', textAlign: 'center', marginVertical: 14 },
  chipsRow: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  chip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999 },
  chipText: { fontSize: 12, fontWeight: '600' },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 15,
    borderRadius: 20,
    marginBottom: 10,
  },
  accordionBody: { marginBottom: 12, marginTop: -4 },
  pingCode: { fontSize: 28, fontWeight: '700', letterSpacing: 6, textAlign: 'center', marginVertical: 10 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: {
    flex: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  addBtnText: { fontSize: 13, fontWeight: '600' },
  alarmTime: { fontSize: 26, fontWeight: '700' },
  habitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 6,
  },
  checkCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  examBadge: { fontSize: 13, fontWeight: '700' },
  modalFull: { flex: 1, paddingTop: 48, paddingHorizontal: 18 },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  modalTitle: { fontSize: 20, fontWeight: '600' },
  weekdaysRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  dayCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraFrame: { flex: 1, borderRadius: 24, overflow: 'hidden', marginBottom: 24 },
});
