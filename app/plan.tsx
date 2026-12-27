import React, { useEffect, useMemo, useState } from 'react';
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
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { Header } from '@/components/Header';
import { BottomNav } from '@/components/BottomNav';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { HoldToLockButton } from '@/components/ui/HoldToLockButton';
import { AppAvatar } from '@/components/ui/AppAvatar';
import { LockIcon, PlusIcon, MoonIcon } from '@/components/icons/Icons';
import { useStore } from '@/store';
import {
  commitNativePlan,
  enableDnsVpn,
  saveStudentRoutines,
} from '@/native/FocusNative';
import {
  DEFAULT_SOCIAL_APPS,
  buildPlainEnglishPlanSummary,
  formatDaysRemaining,
  formatMinutesLabel,
  formatMinutesOfDay,
} from '@/utils/progression';

const QUICK_MINUTES = [0, 15, 30, 45, 60];
const DURATION_PRESETS = [
  { label: 'Today', days: 1 },
  { label: '7 Days', days: 7 },
  { label: '14 Days', days: 14 },
  { label: '30 Days', days: 30 },
];
const WEEKDAYS = [
  { id: 1, short: 'S' },
  { id: 2, short: 'M' },
  { id: 3, short: 'T' },
  { id: 4, short: 'W' },
  { id: 5, short: 'T' },
  { id: 6, short: 'F' },
  { id: 7, short: 'S' },
];

export default function PlanScreen() {
  const { colors, theme } = useTheme();
  const snapshot = useStore((s) => s.snapshot);
  const permissions = useStore((s) => s.permissions);
  const installedApps = useStore((s) => s.installedApps);
  const routines = useStore((s) => s.routines);
  const hydrateFromNative = useStore((s) => s.hydrateFromNative);
  const refreshPermissions = useStore((s) => s.refreshPermissions);
  const setFallbackPlan = useStore((s) => s.setFallbackPlan);

  const existingPlan = snapshot.plan;
  const isLocked = Boolean(existingPlan?.isLocked && existingPlan.remainingCommitmentMs > 0);
  const existingRemainingDays = existingPlan?.remainingCommitmentMs
    ? Math.max(1, Math.ceil(existingPlan.remainingCommitmentMs / 86_400_000))
    : existingPlan?.durationDays ?? 30;

  const [blockAllSocial, setBlockAllSocial] = useState<boolean>(existingPlan?.blockAllSocial ?? true);
  const [freezeUpdates, setFreezeUpdates] = useState<boolean>(existingPlan?.freezeUpdatesWhileLocked ?? false);
  const [networkDnsShield, setNetworkDnsShield] = useState<boolean>(existingPlan?.networkDnsShieldEnabled ?? false);
  const [durationDays, setDurationDays] = useState<number>(existingRemainingDays);
  const [durationExplicitlyExtended, setDurationExplicitlyExtended] = useState<boolean>(false);
  const [activeDays, setActiveDays] = useState<number[]>(
    existingPlan?.activeDaysOfWeek?.length ? existingPlan.activeDaysOfWeek : [1, 2, 3, 4, 5, 6, 7]
  );
  const [rules, setRules] = useState<Record<string, number>>(
    existingPlan?.rules ?? {
      'com.instagram.android': 30 * 60,
      'com.zhiliaoapp.musically': 0,
      'com.twitter.android': 0,
      'com.facebook.katana': 0,
      'com.snapchat.android': 0,
      'com.reddit.frontpage': 0,
    }
  );
  const [customDomains, setCustomDomains] = useState<string[]>(existingPlan?.customBlockedDomains ?? []);
  const [domainInput, setDomainInput] = useState('');
  const [showAppPicker, setShowAppPicker] = useState(false);
  const [appSearch, setAppSearch] = useState('');
  const [saving, setSaving] = useState(false);

  // Sync local draft whenever authoritative native plan hydrates
  useEffect(() => {
    if (existingPlan) {
      setBlockAllSocial(existingPlan.blockAllSocial);
      setFreezeUpdates(existingPlan.freezeUpdatesWhileLocked);
      setNetworkDnsShield(existingPlan.networkDnsShieldEnabled);
      const remDays = existingPlan.isLocked && existingPlan.remainingCommitmentMs > 0
        ? Math.max(1, Math.ceil(existingPlan.remainingCommitmentMs / 86_400_000))
        : existingPlan.durationDays;
      setDurationDays(remDays);
      setDurationExplicitlyExtended(false);
      setActiveDays(existingPlan.activeDaysOfWeek.length ? existingPlan.activeDaysOfWeek : [1, 2, 3, 4, 5, 6, 7]);
      setRules(existingPlan.rules);
      setCustomDomains(existingPlan.customBlockedDomains);
    }
  }, [existingPlan?.planId, existingPlan?.isLocked, existingPlan?.remainingCommitmentMs]);

  const installedByPkg = useMemo(() => {
    const map: Record<string, { name: string; icon: string | null }> = {};
    for (const a of installedApps) {
      map[a.packageName] = { name: a.name, icon: a.icon };
    }
    return map;
  }, [installedApps]);

  const appNamesByPkg = useMemo(() => {
    const map: Record<string, string> = {};
    for (const d of DEFAULT_SOCIAL_APPS) map[d.packageName] = d.name;
    for (const a of installedApps) map[a.packageName] = a.name;
    return map;
  }, [installedApps]);

  const displayedAppRows = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{ packageName: string; name: string; icon: string | null; isCustom: boolean }> = [];
    for (const def of DEFAULT_SOCIAL_APPS) {
      seen.add(def.packageName);
      list.push({
        packageName: def.packageName,
        name: installedByPkg[def.packageName]?.name || def.name,
        icon: installedByPkg[def.packageName]?.icon || null,
        isCustom: false,
      });
    }
    for (const pkg of Object.keys(rules)) {
      if (!seen.has(pkg)) {
        seen.add(pkg);
        list.push({
          packageName: pkg,
          name: installedByPkg[pkg]?.name || pkg,
          icon: installedByPkg[pkg]?.icon || null,
          isCustom: true,
        });
      }
    }
    return list;
  }, [rules, installedByPkg]);

  const getEffectiveLockedLimitSec = (pkg: string): number | null => {
    if (!isLocked || !existingPlan) return null;
    if (pkg in existingPlan.rules) return existingPlan.rules[pkg];
    if (existingPlan.blockAllSocial && DEFAULT_SOCIAL_APPS.some((d) => d.packageName === pkg)) {
      return 0;
    }
    return null;
  };

  const handleSetAppMinutes = (pkg: string, minutes: number) => {
    const nextSec = minutes * 60;
    const lockedLimit = getEffectiveLockedLimitSec(pkg);
    if (lockedLimit !== null && nextSec > lockedLimit) {
      Alert.alert(
        'Locked Plan',
        'You cannot increase an app’s daily allowance while your plan is locked. You can only lower limits or block more apps.'
      );
      return;
    }
    Haptics.selectionAsync().catch(() => {});
    setRules((prev) => ({ ...prev, [pkg]: nextSec }));
  };

  const handleRemoveDraftRule = (pkg: string) => {
    if (isLocked && existingPlan && pkg in existingPlan.rules) return;
    Haptics.selectionAsync().catch(() => {});
    setRules((prev) => {
      const next = { ...prev };
      delete next[pkg];
      return next;
    });
  };

  const handleToggleDay = (dayId: number) => {
    const currentlyIncluded = activeDays.includes(dayId);
    if (isLocked && existingPlan?.activeDaysOfWeek.includes(dayId) && currentlyIncluded) {
      Alert.alert('Locked Plan', 'You cannot remove scheduled days while locked. You can only add days.');
      return;
    }
    Haptics.selectionAsync().catch(() => {});
    if (currentlyIncluded) {
      if (activeDays.length <= 1) return;
      setActiveDays(activeDays.filter((d) => d !== dayId));
    } else {
      setActiveDays([...activeDays, dayId].sort());
    }
  };

  const handleAddDomain = () => {
    const cleaned = domainInput
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .split('/')[0]
      .replace(/^www\./, '');
    if (!cleaned || !cleaned.includes('.')) {
      Alert.alert('Enter a website', 'Example: news.ycombinator.com or twitch.tv');
      return;
    }
    if (!customDomains.includes(cleaned)) {
      setCustomDomains([...customDomains, cleaned]);
    }
    setDomainInput('');
  };

  const handleRemoveDomain = (domain: string) => {
    if (isLocked && existingPlan?.customBlockedDomains.includes(domain)) return;
    Haptics.selectionAsync().catch(() => {});
    setCustomDomains((prev) => prev.filter((d) => d !== domain));
  };

  const handleToggleDnsShield = async (nextVal: boolean) => {
    if (!nextVal) {
      if (isLocked && existingPlan?.networkDnsShieldEnabled) return;
      setNetworkDnsShield(false);
      return;
    }
    if (!permissions.vpnPrepared) {
      const granted = await enableDnsVpn();
      await refreshPermissions();
      if (!granted) {
        Alert.alert(
          'VPN Permission Needed',
          'Allow the local on-device VPN prompt to enable Network Domain Shield. Your traffic stays 100% on your phone.'
        );
        return;
      }
    }
    setNetworkDnsShield(true);
  };

  const handleUpdateRoutine = async (updates: {
    bedtimeEnabled?: boolean;
    bedtimeStartMin?: number;
    bedtimeEndMin?: number;
    morningLockEnabled?: boolean;
  }) => {
    const nextBedtimeEnabled = updates.bedtimeEnabled ?? routines.bedtimeEnabled;
    const nextStart = ((updates.bedtimeStartMin ?? routines.bedtimeStartMin) + 1440) % 1440;
    const nextEnd = ((updates.bedtimeEndMin ?? routines.bedtimeEndMin) + 1440) % 1440;
    const nextMorning = updates.morningLockEnabled ?? routines.morningLockEnabled;

    const res = await saveStudentRoutines(nextBedtimeEnabled, nextStart, nextEnd, nextMorning);
    if (!res.success) {
      Alert.alert('Locked Routine', res.message);
      return;
    }
    Haptics.selectionAsync().catch(() => {});
    await hydrateFromNative();
  };

  const handleCommit = async (lockNow: boolean) => {
    setSaving(true);
    try {
      // B1 FIX: When tightening an already-locked plan without explicitly extending duration,
      // send durationDays: 0 so native BlockerEngine preserves exact remainingCommitmentMs!
      const effectiveDurationToSend =
        isLocked && !durationExplicitlyExtended ? 0 : durationDays;

      const payload = {
        planId: existingPlan?.planId || `plan-${Date.now()}`,
        name: durationDays >= 28 ? 'Monthly Focus Plan' : `${durationDays}-Day Focus Plan`,
        isLocked: lockNow,
        strictMode: true,
        blockAllSocial,
        freezeUpdatesWhileLocked: freezeUpdates,
        networkDnsShieldEnabled: networkDnsShield,
        durationDays: effectiveDurationToSend,
        activeDaysOfWeek: activeDays,
        rules,
        customBlockedDomains: customDomains,
      };
      const res = await commitNativePlan(payload);
      if (!res.success) {
        Alert.alert('Cannot Loosen Locked Plan', res.message);
      } else {
        setFallbackPlan({
          ...payload,
          durationDays: isLocked && !durationExplicitlyExtended
            ? (existingPlan?.durationDays ?? durationDays)
            : durationDays,
          createdAtUtcMs: existingPlan?.createdAtUtcMs ?? Date.now(),
          remainingCommitmentMs:
            isLocked && !durationExplicitlyExtended
              ? (existingPlan?.remainingCommitmentMs ?? 0)
              : lockNow
                ? durationDays * 86_400_000
                : 0,
          anchoredTzOffsetMs: existingPlan?.anchoredTzOffsetMs ?? -new Date().getTimezoneOffset() * 60_000,
        });
        setDurationExplicitlyExtended(false);
        await hydrateFromNative();
        Alert.alert(
          lockNow ? (isLocked ? 'Locked Plan Tightened' : 'Commitment Locked') : 'Draft Saved',
          lockNow
            ? isLocked
              ? 'Your tighter rules are now active without resetting your remaining time.'
              : `Your ${durationDays}-day strict plan is now enforced natively.`
            : 'Draft plan saved. Hold the lock button whenever you are ready to make it strict.'
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const summaryText = useMemo(
    () =>
      buildPlainEnglishPlanSummary({
        durationDays,
        blockAllSocial,
        rules,
        appNamesByPackage: appNamesByPkg,
      }),
    [durationDays, blockAllSocial, rules, appNamesByPkg]
  );

  const filteredPickerApps = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    return installedApps.filter((a) => !q || a.name.toLowerCase().includes(q));
  }, [installedApps, appSearch]);

  const bedtimeHoursLocked = isLocked && routines.bedtimeEnabled;

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Header
        title="Strict Plan"
        subtitle={
          isLocked && existingPlan
            ? `Locked · ${formatDaysRemaining(existingPlan.remainingCommitmentMs)}`
            : 'Plan daily limits with zero loopholes'
        }
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Locked Status Callout */}
        {isLocked && existingPlan && (
          <Card variant="danger" padding="md" style={styles.gap}>
            <View style={styles.rowStart}>
              <LockIcon size={18} color={colors.dangerText} />
              <View style={styles.flex1}>
                <Text
                  style={[
                    styles.bodyMedium,
                    { color: colors.dangerText, fontFamily: theme.typography.bodyMedium.fontFamily },
                  ]}
                >
                  Locked · {formatDaysRemaining(existingPlan.remainingCommitmentMs)}
                </Text>
                <Text style={[styles.bodySmall, { color: colors.textSecondary, marginTop: 2 }]}>
                  You can tighten limits or add more blocked apps/websites anytime — your remaining lock countdown stays intact unless you explicitly extend it.
                </Text>
              </View>
            </View>
          </Card>
        )}

        {/* Master One-Tap Block All Social Media Toggle */}
        <Card padding="md" style={styles.gap}>
          <View style={styles.rowBetween}>
            <View style={styles.flex1}>
              <Text
                style={[
                  styles.cardTitle,
                  { color: colors.textPrimary, fontFamily: theme.typography.heading.fontFamily },
                ]}
              >
                Block All Social Media
              </Text>
              <Text style={[styles.bodySmall, { color: colors.textSecondary, marginTop: 3 }]}>
                Blocks all social apps, lite/modded clients, cloners, and web versions by default. Set exceptions below (like Instagram 30m/day).
              </Text>
            </View>
            <Switch
              value={blockAllSocial}
              disabled={isLocked && Boolean(existingPlan?.blockAllSocial)}
              onValueChange={(v) => {
                Haptics.selectionAsync().catch(() => {});
                setBlockAllSocial(v);
              }}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>
        </Card>

        {/* Per-App Daily Allowances */}
        <View style={styles.sectionHeader}>
          <Text
            style={[
              styles.sectionTitle,
              { color: colors.textPrimary, fontFamily: theme.typography.heading.fontFamily },
            ]}
          >
            Daily App Allowances
          </Text>
          <TouchableOpacity
            onPress={() => setShowAppPicker(true)}
            activeOpacity={0.75}
            style={[styles.addBtn, { backgroundColor: colors.primarySoft }]}
          >
            <PlusIcon size={14} color={colors.primaryText} />
            <Text style={[styles.addBtnText, { color: colors.primaryText }]}>Add App</Text>
          </TouchableOpacity>
        </View>

        <Card padding="sm" style={styles.gap}>
          {displayedAppRows.map((item, idx) => {
            const currentSec =
              item.packageName in rules
                ? rules[item.packageName]
                : blockAllSocial
                  ? 0
                  : -1;
            const currentMin = currentSec >= 0 ? Math.round(currentSec / 60) : -1;
            const lockedLimitSec = getEffectiveLockedLimitSec(item.packageName);
            const canRemoveRule =
              item.packageName in rules &&
              (!isLocked || !existingPlan || !(item.packageName in existingPlan.rules));

            return (
              <View
                key={item.packageName}
                style={[
                  styles.appRuleRow,
                  idx > 0 && { borderTopWidth: 1, borderTopColor: colors.border },
                ]}
              >
                <View style={styles.rowBetween}>
                  <View style={styles.rowStart}>
                    <AppAvatar name={item.name} iconUri={item.icon} size={32} />
                    <Text
                      style={[
                        styles.bodyMedium,
                        { color: colors.textPrimary, fontFamily: theme.typography.bodyMedium.fontFamily },
                      ]}
                      numberOfLines={1}
                    >
                      {item.name}
                    </Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Text
                      style={[
                        styles.monoSmall,
                        {
                          color: currentMin === 0 ? colors.dangerText : colors.primaryText,
                          fontFamily: theme.typography.mono.fontFamily,
                        },
                      ]}
                    >
                      {currentMin < 0 ? 'Unrestricted' : formatMinutesLabel(currentMin)}
                    </Text>
                    {canRemoveRule && (item.isCustom || !blockAllSocial) && (
                      <TouchableOpacity onPress={() => handleRemoveDraftRule(item.packageName)}>
                        <Text style={[styles.caption, { color: colors.textMuted }]}>Remove</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                </View>

                <View style={styles.pillsRow}>
                  {QUICK_MINUTES.map((m) => {
                    const selected = currentMin === m;
                    const blockedByLock = lockedLimitSec !== null && m * 60 > lockedLimitSec;
                    return (
                      <TouchableOpacity
                        key={m}
                        disabled={blockedByLock}
                        onPress={() => handleSetAppMinutes(item.packageName, m)}
                        activeOpacity={0.75}
                        style={[
                          styles.pill,
                          {
                            backgroundColor: selected
                              ? m === 0
                                ? colors.danger
                                : colors.primary
                              : colors.surfaceAlt,
                            opacity: blockedByLock ? 0.35 : 1,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.pillText,
                            {
                              color: selected ? '#FFFFFF' : colors.textPrimary,
                              fontFamily: theme.typography.bodyMedium.fontFamily,
                            },
                          ]}
                        >
                          {m === 0 ? 'Blocked' : `${m}m`}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            );
          })}
        </Card>

        {/* Commitment Duration & Active Days */}
        <Card header="Commitment Duration" padding="md" style={styles.gap}>
          <View style={styles.pillsRow}>
            {DURATION_PRESETS.map((p) => {
              const selected = durationDays === p.days;
              const blockedByLock =
                isLocked && existingPlan && p.days * 86_400_000 < existingPlan.remainingCommitmentMs;
              return (
                <TouchableOpacity
                  key={p.days}
                  disabled={Boolean(blockedByLock)}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    setDurationDays(p.days);
                    if (isLocked) setDurationExplicitlyExtended(true);
                  }}
                  activeOpacity={0.75}
                  style={[
                    styles.pill,
                    {
                      flex: 1,
                      backgroundColor: selected ? colors.primary : colors.surfaceAlt,
                      opacity: blockedByLock ? 0.35 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.pillText,
                      { color: selected ? colors.primaryOnFill : colors.textPrimary },
                    ]}
                  >
                    {p.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 14, marginBottom: 8 }]}>
            Active days of the week
          </Text>
          <View style={styles.weekdaysRow}>
            {WEEKDAYS.map((day) => {
              const on = activeDays.includes(day.id);
              return (
                <TouchableOpacity
                  key={day.id}
                  onPress={() => handleToggleDay(day.id)}
                  activeOpacity={0.75}
                  style={[
                    styles.dayCircle,
                    {
                      backgroundColor: on ? colors.primary : colors.surfaceAlt,
                      borderColor: on ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <Text
                    style={{
                      color: on ? colors.primaryOnFill : colors.textSecondary,
                      fontSize: 12,
                      fontWeight: '600',
                    }}
                  >
                    {day.short}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </Card>

        {/* Student Routine Locks (Editable Bedtime Start/End + Morning Lock) */}
        <Card
          header="Student Routine Locks"
          headerRight={<MoonIcon size={17} color={colors.ochreText} />}
          padding="md"
          style={styles.gap}
        >
          <View style={styles.rowBetween}>
            <View style={styles.flex1}>
              <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                Bedtime Wind-Down Lock
              </Text>
              <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                Blocks all social apps from {formatMinutesOfDay(routines.bedtimeStartMin)} to{' '}
                {formatMinutesOfDay(routines.bedtimeEndMin)}
              </Text>
            </View>
            <Switch
              value={routines.bedtimeEnabled}
              disabled={bedtimeHoursLocked}
              onValueChange={(v) => handleUpdateRoutine({ bedtimeEnabled: v })}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>

          {/* Editable Bedtime Hours (locked once strict plan is active!) */}
          <View style={[styles.bedtimeRow, { opacity: bedtimeHoursLocked ? 0.45 : 1 }]}>
            <View style={styles.bedtimeCol}>
              <Text style={[styles.caption, { color: colors.textMuted }]}>Starts</Text>
              <View style={styles.stepperRow}>
                <Button
                  title="−"
                  size="sm"
                  variant="secondary"
                  disabled={bedtimeHoursLocked}
                  onPress={() => handleUpdateRoutine({ bedtimeStartMin: routines.bedtimeStartMin - 30 })}
                />
                <Text style={[styles.monoSmall, { color: colors.textPrimary, fontFamily: theme.typography.mono.fontFamily }]}>
                  {formatMinutesOfDay(routines.bedtimeStartMin)}
                </Text>
                <Button
                  title="+"
                  size="sm"
                  variant="secondary"
                  disabled={bedtimeHoursLocked}
                  onPress={() => handleUpdateRoutine({ bedtimeStartMin: routines.bedtimeStartMin + 30 })}
                />
              </View>
            </View>
            <View style={styles.bedtimeCol}>
              <Text style={[styles.caption, { color: colors.textMuted }]}>Ends</Text>
              <View style={styles.stepperRow}>
                <Button
                  title="−"
                  size="sm"
                  variant="secondary"
                  disabled={bedtimeHoursLocked}
                  onPress={() => handleUpdateRoutine({ bedtimeEndMin: routines.bedtimeEndMin - 30 })}
                />
                <Text style={[styles.monoSmall, { color: colors.textPrimary, fontFamily: theme.typography.mono.fontFamily }]}>
                  {formatMinutesOfDay(routines.bedtimeEndMin)}
                </Text>
                <Button
                  title="+"
                  size="sm"
                  variant="secondary"
                  disabled={bedtimeHoursLocked}
                  onPress={() => handleUpdateRoutine({ bedtimeEndMin: routines.bedtimeEndMin + 30 })}
                />
              </View>
            </View>
          </View>

          <View style={[styles.rowBetween, { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 14, marginTop: 14 }]}>
            <View style={styles.flex1}>
              <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                Morning Routine Lock
              </Text>
              <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                Keep social apps locked every morning until you finish your wake-up alarm mission or first focus session
              </Text>
            </View>
            <Switch
              value={routines.morningLockEnabled}
              disabled={isLocked && routines.morningLockEnabled}
              onValueChange={(v) => handleUpdateRoutine({ morningLockEnabled: v })}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>
        </Card>

        {/* Custom Blocked Websites & Extra Hardening */}
        <Card header="Extra Web & Lock Hardening" padding="md" style={styles.gap}>
          <Text style={[styles.caption, { color: colors.textSecondary, marginBottom: 8 }]}>
            Social web domains (instagram.com, tiktok.com, x.com, youtube.com, reddit.com, etc.) are always blocked for governed apps. Add any extra distracting site:
          </Text>
          <View style={styles.domainRow}>
            <TextInput
              value={domainInput}
              onChangeText={setDomainInput}
              placeholder="e.g. twitch.tv"
              placeholderTextColor={colors.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.input,
                {
                  flex: 1,
                  backgroundColor: colors.surfaceAlt,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                },
              ]}
            />
            <Button title="Add" onPress={handleAddDomain} variant="secondary" size="sm" />
          </View>

          {customDomains.length > 0 && (
            <View style={[styles.pillsRow, { marginTop: 10 }]}>
              {customDomains.map((d) => {
                const lockedDomain = isLocked && existingPlan?.customBlockedDomains.includes(d);
                return (
                  <View
                    key={d}
                    style={[
                      styles.domainChip,
                      { backgroundColor: colors.surfaceAlt, borderColor: colors.border },
                    ]}
                  >
                    <Text style={[styles.caption, { color: colors.textPrimary }]}>{d}</Text>
                    {!lockedDomain && (
                      <TouchableOpacity
                        onPress={() => handleRemoveDomain(d)}
                        style={{ marginLeft: 6, paddingHorizontal: 2 }}
                        accessibilityLabel={`Remove ${d}`}
                      >
                        <Text style={[styles.caption, { color: colors.textMuted, fontWeight: '700' }]}>×</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })}
            </View>
          )}

          <View style={[styles.rowBetween, { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 14, marginTop: 14 }]}>
            <View style={styles.flex1}>
              <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                Lock Local Network Domain Shield
              </Text>
              <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                Blocks social websites at the device DNS level (100% local, zero cloud).
              </Text>
            </View>
            <Switch
              value={networkDnsShield}
              disabled={isLocked && Boolean(existingPlan?.networkDnsShieldEnabled)}
              onValueChange={handleToggleDnsShield}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>

          <View style={[styles.rowBetween, { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 14, marginTop: 14 }]}>
            <View style={styles.flex1}>
              <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                Freeze App Updates While Locked
              </Text>
              <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                Defers Focus Blossom self-updates until your commitment ends.
              </Text>
            </View>
            <Switch
              value={freezeUpdates}
              disabled={isLocked && Boolean(existingPlan?.freezeUpdatesWhileLocked)}
              onValueChange={setFreezeUpdates}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor="#FFFFFF"
            />
          </View>
        </Card>

        {/* Plain-English Commitment Summary + Deliberate Hold-to-Lock */}
        <Card variant="soft" padding="md" style={styles.gap}>
          <Text
            style={[
              styles.cardTitle,
              { color: colors.textPrimary, fontFamily: theme.typography.heading.fontFamily, marginBottom: 6 },
            ]}
          >
            Commitment Summary
          </Text>
          <Text style={[styles.bodySmall, { color: colors.textSecondary, marginBottom: 16 }]}>
            {summaryText}
          </Text>

          {isLocked ? (
            <Button
              title={saving ? 'Applying...' : 'Apply Tighter Rules'}
              onPress={() => handleCommit(true)}
              variant="primary"
              fullWidth
              disabled={saving}
            />
          ) : (
            <View style={{ gap: 10 }}>
              <HoldToLockButton
                label={`Hold to Lock for ${durationDays === 1 ? '24 Hours' : `${durationDays} Days`}`}
                holdingLabel="Keep holding to seal strict lock..."
                disabled={saving}
                onComplete={() => handleCommit(true)}
              />
              <Button
                title="Save as Draft (Unlocked)"
                onPress={() => handleCommit(false)}
                variant="outline"
                size="sm"
                fullWidth
                disabled={saving}
              />
            </View>
          )}
        </Card>
      </ScrollView>

      {/* Installed App Picker Modal */}
      <Modal visible={showAppPicker} animationType="slide" onRequestClose={() => setShowAppPicker(false)}>
        <View style={[styles.screen, { backgroundColor: colors.background }]}>
          <Header
            title="Add App to Plan"
            subtitle="Essential phone & emergency apps are protected"
            rightAction={
              <Button title="Done" onPress={() => setShowAppPicker(false)} variant="ghost" size="sm" />
            }
          />
          <View style={{ paddingHorizontal: 20, marginBottom: 12 }}>
            <TextInput
              value={appSearch}
              onChangeText={setAppSearch}
              placeholder="Search installed apps..."
              placeholderTextColor={colors.textMuted}
              style={[
                styles.input,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                },
              ]}
            />
          </View>
          <ScrollView
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}
            keyboardShouldPersistTaps="handled"
          >
            {filteredPickerApps.length === 0 ? (
              <Text style={[styles.bodySmall, { color: colors.textSecondary, marginTop: 12 }]}>
                No matching installed apps found on this device.
              </Text>
            ) : (
              filteredPickerApps.map((app) => {
                const alreadyAdded = app.packageName in rules;
                return (
                  <TouchableOpacity
                    key={app.packageName}
                    onPress={() => {
                      if (!alreadyAdded) {
                        setRules((prev) => ({ ...prev, [app.packageName]: 0 }));
                        Haptics.selectionAsync().catch(() => {});
                      }
                      setShowAppPicker(false);
                    }}
                    activeOpacity={0.75}
                    style={[
                      styles.pickerRow,
                      { borderBottomColor: colors.border },
                    ]}
                  >
                    <AppAvatar name={app.name} iconUri={app.icon} size={34} />
                    <View style={styles.flex1}>
                      <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>{app.name}</Text>
                      <Text style={[styles.caption, { color: colors.textMuted }]}>
                        {app.isSocial ? 'Social media' : 'Installed app'}
                      </Text>
                    </View>
                    <Text style={[styles.caption, { color: alreadyAdded ? colors.primaryText : colors.textSecondary }]}>
                      {alreadyAdded ? 'Added' : 'Block'}
                    </Text>
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>
        </View>
      </Modal>

      <BottomNav />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, paddingBottom: 28 },
  gap: { marginBottom: 14 },
  rowStart: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  flex1: { flex: 1 },
  cardTitle: { fontSize: 16, lineHeight: 21 },
  bodyMedium: { fontSize: 14, fontWeight: '600' },
  bodySmall: { fontSize: 13, lineHeight: 19 },
  caption: { fontSize: 12, lineHeight: 16 },
  monoSmall: { fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
    marginBottom: 10,
  },
  sectionTitle: { fontSize: 17 },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  addBtnText: { fontSize: 12, fontWeight: '600' },
  appRuleRow: { paddingVertical: 12, paddingHorizontal: 4, gap: 10 },
  pillsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: {
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillText: { fontSize: 12, fontWeight: '600' },
  weekdaysRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  dayCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bedtimeRow: { flexDirection: 'row', gap: 12, marginTop: 12 },
  bedtimeCol: { flex: 1, gap: 6 },
  stepperRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  domainRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  domainChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
});
