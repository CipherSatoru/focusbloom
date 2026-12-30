import React, { useEffect, useMemo, useState } from 'react';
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
import { useTheme } from '@/theme/ThemeProvider';
import { Header } from '@/components/Header';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { HoldToLockButton } from '@/components/ui/HoldToLockButton';
import { AppAvatar } from '@/components/ui/AppAvatar';
import { TimeDurationPicker } from '@/components/ui/TimeDurationPicker';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import {
  BellIcon,
  CalendarIcon,
  LockIcon,
  MenuIcon,
  PlusIcon,
  TrashIcon,
  ChevronDownIcon,
  GlobeIcon,
  MoonIcon,
} from '@/components/icons/Icons';
import { hasAllCoreProtections, useStore } from '@/store';
import {
  commitNativePlan,
  enableDnsVpn,
  isAndroidNative,
  openNotificationAccessSettings,
  saveStudentRoutines,
  syncOnlineSocialDomains,
} from '@/native/FocusNative';
import {
  DEFAULT_SOCIAL_APPS,
  buildPlainEnglishPlanSummary,
  computePlanProgress,
  formatDaysRemaining,
  formatDurationShort,
  formatMinutesLabel,
  formatMinutesOfDay,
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

export default function PlanScreen() {
  const { colors, theme } = useTheme();
  const insets = useSafeAreaInsets();
  const snapshot = useStore((s) => s.snapshot);
  const permissions = useStore((s) => s.permissions);
  const installedApps = useStore((s) => s.installedApps);
  const routines = useStore((s) => s.routines);
  const hydrateFromNative = useStore((s) => s.hydrateFromNative);
  const refreshPermissions = useStore((s) => s.refreshPermissions);
  const loadInstalledApps = useStore((s) => s.loadInstalledApps);
  const openSetupWizard = useStore((s) => s.openSetupWizard);
  const setFallbackPlan = useStore((s) => s.setFallbackPlan);

  const existingPlan = snapshot.plan;
  const isLocked = Boolean(existingPlan?.isLocked && existingPlan.remainingCommitmentMs > 0);
  const existingRemainingDays = existingPlan?.remainingCommitmentMs
    ? Math.max(1, Math.ceil(existingPlan.remainingCommitmentMs / 86_400_000))
    : existingPlan?.durationDays ?? 30;

  // By default, ONLY block what the user explicitly selects!
  const [blockAllSocial, setBlockAllSocial] = useState<boolean>(existingPlan?.blockAllSocial ?? false);
  const [freezeUpdates, setFreezeUpdates] = useState<boolean>(existingPlan?.freezeUpdatesWhileLocked ?? false);
  const [networkDnsShield, setNetworkDnsShield] = useState<boolean>(existingPlan?.networkDnsShieldEnabled ?? false);
  const [durationDays, setDurationDays] = useState<number>(existingRemainingDays);
  const [durationExplicitlyExtended, setDurationExplicitlyExtended] = useState<boolean>(false);
  const [activeDays, setActiveDays] = useState<number[]>(
    existingPlan?.activeDaysOfWeek?.length ? existingPlan.activeDaysOfWeek : [1, 2, 3, 4, 5, 6, 7]
  );
  const [rules, setRules] = useState<Record<string, number>>(existingPlan?.rules ?? {});
  const [mutedNotifPkgs, setMutedNotifPkgs] = useState<string[]>(
    existingPlan?.mutedNotificationPackages ?? []
  );
  const [customDomains, setCustomDomains] = useState<string[]>(existingPlan?.customBlockedDomains ?? []);
  const [domainInput, setDomainInput] = useState('');

  // UI disclosure state (keeps main screen clean & uncluttered)
  const [editingAppPkg, setEditingAppPkg] = useState<string | null>(null);
  const [pickerCustomPkg, setPickerCustomPkg] = useState<string | null>(null);
  const [showAppPicker, setShowAppPicker] = useState(false);
  const [pickerFilter, setPickerFilter] = useState<'all' | 'social'>('all');
  const [appSearch, setAppSearch] = useState('');
  const [showDurationSection, setShowDurationSection] = useState(!isLocked);
  const [showWebSection, setShowWebSection] = useState(false);
  const [showRoutinesSection, setShowRoutinesSection] = useState(false);
  const [showAdvancedSection, setShowAdvancedSection] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncingDomains, setSyncingDomains] = useState(false);

  const committedPlanSyncKey = useMemo(() => {
    if (!existingPlan) return 'none';
    return JSON.stringify({
      planId: existingPlan.planId,
      isLocked: existingPlan.isLocked,
      blockAllSocial: existingPlan.blockAllSocial,
      freezeUpdatesWhileLocked: existingPlan.freezeUpdatesWhileLocked,
      networkDnsShieldEnabled: existingPlan.networkDnsShieldEnabled,
      durationDays: existingPlan.durationDays,
      activeDaysOfWeek: existingPlan.activeDaysOfWeek,
      rules: existingPlan.rules,
      customBlockedDomains: existingPlan.customBlockedDomains,
      mutedNotificationPackages: existingPlan.mutedNotificationPackages || [],
    });
  }, [existingPlan]);

  useEffect(() => {
    if (existingPlan) {
      setBlockAllSocial(existingPlan.blockAllSocial);
      setFreezeUpdates(existingPlan.freezeUpdatesWhileLocked);
      setNetworkDnsShield(existingPlan.networkDnsShieldEnabled);
      const remDays =
        existingPlan.isLocked && existingPlan.remainingCommitmentMs > 0
          ? Math.max(1, Math.ceil(existingPlan.remainingCommitmentMs / 86_400_000))
          : existingPlan.durationDays;
      setDurationDays(remDays);
      setDurationExplicitlyExtended(false);
      setActiveDays(
        existingPlan.activeDaysOfWeek.length ? existingPlan.activeDaysOfWeek : [1, 2, 3, 4, 5, 6, 7]
      );
      setRules(existingPlan.rules);
      setMutedNotifPkgs(existingPlan.mutedNotificationPackages ?? []);
      setCustomDomains(existingPlan.customBlockedDomains);
    }
  }, [committedPlanSyncKey]);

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

  // STRICT: Only display installed apps the user put into their plan!
  // Uninstalled apps remain silently stored in native memory (.fb_guard_vault + plan.rules)
  // and automatically reappear with their exact limit & daily usage if reinstalled.
  const selectedAppRows = useMemo(() => {
    const uninstalledSet = new Set(snapshot.uninstalledGuardedPackages || []);
    return Object.keys(rules)
      .filter((pkg) => {
        const isUninstalled =
          uninstalledSet.has(pkg) || (installedApps.length > 0 && !installedByPkg[pkg]);
        return !isUninstalled;
      })
      .map((pkg) => ({
        packageName: pkg,
        name: installedByPkg[pkg]?.name || appNamesByPkg[pkg] || pkg.split('.').pop() || pkg,
        icon: installedByPkg[pkg]?.icon || null,
        limitSec: rules[pkg],
        usedSec: snapshot.usageSecondsToday[pkg] || 0,
        isLockedRule: Boolean(isLocked && existingPlan && pkg in existingPlan.rules),
        isNotifMuted: mutedNotifPkgs.includes(pkg),
        isLockedNotifMuted: Boolean(
          isLocked && existingPlan?.mutedNotificationPackages?.includes(pkg)
        ),
      }));
  }, [
    rules,
    mutedNotifPkgs,
    installedByPkg,
    installedApps.length,
    appNamesByPkg,
    snapshot.usageSecondsToday,
    snapshot.uninstalledGuardedPackages,
    isLocked,
    existingPlan,
  ]);

  const planProgress = useMemo(() => {
    if (!isLocked || !existingPlan) return null;
    return computePlanProgress(existingPlan.durationDays, existingPlan.remainingCommitmentMs);
  }, [isLocked, existingPlan]);

  const getLockedMaxSecondsForApp = (pkg: string): number | null => {
    if (!isLocked || !existingPlan) return null;
    if (pkg in existingPlan.rules) return existingPlan.rules[pkg];
    if (
      existingPlan.blockAllSocial &&
      (DEFAULT_SOCIAL_APPS.some((d) => d.packageName === pkg) ||
        installedApps.some((a) => a.packageName === pkg && a.isSocial))
    ) {
      return 0;
    }
    return null;
  };

  const handleUpdateAppSeconds = (pkg: string, nextSec: number) => {
    const clampedSec = Math.max(0, Math.min(24 * 3600, nextSec));
    const maxLockedSec = getLockedMaxSecondsForApp(pkg);
    if (maxLockedSec !== null && clampedSec > maxLockedSec) {
      Alert.alert(
        'Cannot Increase Limit',
        'While a plan is locked, you can only keep or reduce an app’s daily time—never increase it.'
      );
      return;
    }
    Haptics.selectionAsync().catch(() => {});
    setRules((prev) => ({ ...prev, [pkg]: clampedSec }));
  };

  const handleToggleAppNotifications = (pkg: string, allowNotifications: boolean) => {
    const lockedMuted = Boolean(
      isLocked && existingPlan?.mutedNotificationPackages?.includes(pkg)
    );
    if (allowNotifications && lockedMuted) {
      Alert.alert(
        'Notifications Locked Off',
        'You chose not to allow notifications from this app while locked. This choice is irreversible until your plan finishes.'
      );
      return;
    }
    setMutedNotifPkgs((prev) => {
      if (allowNotifications) {
        return prev.filter((p) => p !== pkg);
      }
      return prev.includes(pkg) ? prev : [...prev, pkg];
    });
  };

  const handleRemoveApp = (pkg: string) => {
    if (isLocked && existingPlan && pkg in existingPlan.rules) {
      Alert.alert(
        'Locked App',
        'You cannot remove an app once your plan is locked. You can only add more apps or lower daily limits.'
      );
      return;
    }
    Haptics.selectionAsync().catch(() => {});
    if (editingAppPkg === pkg) setEditingAppPkg(null);
    if (pickerCustomPkg === pkg) setPickerCustomPkg(null);
    setRules((prev) => {
      const next = { ...prev };
      delete next[pkg];
      return next;
    });
    setMutedNotifPkgs((prev) => prev.filter((p) => p !== pkg));
  };

  const applyAllInstalledSocialApps = (defaultSeconds: number) => {
    Haptics.selectionAsync().catch(() => {});
    setRules((prev) => {
      const next = { ...prev };
      const socialCandidates = installedApps.filter((a) => a.isSocial);
      if (socialCandidates.length > 0) {
        for (const app of socialCandidates) {
          if (!(app.packageName in next)) {
            const maxLocked = getLockedMaxSecondsForApp(app.packageName);
            next[app.packageName] = maxLocked !== null ? Math.min(defaultSeconds, maxLocked) : defaultSeconds;
          }
        }
      } else {
        for (const def of DEFAULT_SOCIAL_APPS) {
          if (!(def.packageName in next)) {
            const maxLocked = getLockedMaxSecondsForApp(def.packageName);
            next[def.packageName] = maxLocked !== null ? Math.min(defaultSeconds, maxLocked) : defaultSeconds;
          }
        }
      }
      return next;
    });
  };

  const handleAddAllInstalledSocialApps = () => {
    Alert.alert(
      'Default Daily Time for Social Apps',
      'Would you like to give each social app a 30-minute daily allowance (which you can adjust per app before locking) or block them completely?',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: '30m / day each', onPress: () => applyAllInstalledSocialApps(30 * 60) },
        { text: 'Block completely (0m)', style: 'destructive', onPress: () => applyAllInstalledSocialApps(0) },
      ]
    );
  };

  const handleToggleDay = (dayId: number) => {
    const currentlyIncluded = activeDays.includes(dayId);
    if (isLocked && existingPlan?.activeDaysOfWeek.includes(dayId) && currentlyIncluded) {
      Alert.alert('Locked Plan', 'You cannot remove scheduled days while locked.');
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
      Alert.alert('Enter a website domain', 'Example: tiktok.com or twitch.tv');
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

  const handleSyncOnlineList = async () => {
    setSyncingDomains(true);
    try {
      const res = await syncOnlineSocialDomains();
      await hydrateFromNative();
      Alert.alert(res.success ? 'Social Domain List Synced' : 'Sync Notice', res.message);
    } finally {
      setSyncingDomains(false);
    }
  };

  const handleToggleDnsShield = async (nextVal: boolean) => {
    if (!nextVal) {
      if (isLocked && existingPlan?.networkDnsShieldEnabled) return;
      setNetworkDnsShield(false);
      return;
    }
    setNetworkDnsShield(true);
    if (!permissions.vpnPrepared) {
      const granted = await enableDnsVpn();
      await refreshPermissions();
      if (!granted) {
        setNetworkDnsShield(false);
        Alert.alert(
          'Local VPN Permission Needed',
          'Allow the local on-device VPN prompt to block social media domains across all apps. Your study sites stay fast and untouched.'
        );
      }
    }
  };

  const handleUpdateRoutine = async (updates: {
    bedtimeEnabled?: boolean;
    bedtimeStartMin?: number;
    bedtimeEndMin?: number;
    morningLockEnabled?: boolean;
  }) => {
    const prevRoutines = useStore.getState().routines;
    const nextBedtimeEnabled = updates.bedtimeEnabled ?? prevRoutines.bedtimeEnabled;
    const nextStart = ((updates.bedtimeStartMin ?? prevRoutines.bedtimeStartMin) + 1440) % 1440;
    const nextEnd = ((updates.bedtimeEndMin ?? prevRoutines.bedtimeEndMin) + 1440) % 1440;
    const nextMorning = updates.morningLockEnabled ?? prevRoutines.morningLockEnabled;

    useStore.setState((s) => ({
      routines: {
        ...s.routines,
        bedtimeEnabled: nextBedtimeEnabled,
        bedtimeStartMin: nextStart,
        bedtimeEndMin: nextEnd,
        morningLockEnabled: nextMorning,
      },
    }));

    const res = await saveStudentRoutines(nextBedtimeEnabled, nextStart, nextEnd, nextMorning);
    if (!res.success) {
      useStore.setState({ routines: prevRoutines });
      Alert.alert('Locked Routine', res.message);
    }
  };

  const executeCommit = async (lockNow: boolean) => {
    setSaving(true);
    try {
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
        mutedNotificationPackages: mutedNotifPkgs,
      };
      const res = await commitNativePlan(payload);
      if (!res.success) {
        Alert.alert('Cannot Loosen Locked Plan', res.message);
      } else {
        setFallbackPlan({
          ...payload,
          durationDays:
            isLocked && !durationExplicitlyExtended
              ? existingPlan?.durationDays ?? durationDays
              : durationDays,
          createdAtUtcMs: existingPlan?.createdAtUtcMs ?? Date.now(),
          remainingCommitmentMs:
            isLocked && !durationExplicitlyExtended
              ? existingPlan?.remainingCommitmentMs ?? 0
              : lockNow
                ? durationDays * 86_400_000
                : 0,
          anchoredTzOffsetMs:
            existingPlan?.anchoredTzOffsetMs ?? -new Date().getTimezoneOffset() * 60_000,
        });
        setDurationExplicitlyExtended(false);
        await hydrateFromNative();
        Alert.alert(
          lockNow ? (isLocked ? 'Plan Tightened' : 'Commitment Locked') : 'Draft Saved',
          lockNow
            ? isLocked
              ? 'Your tighter rules are now enforced. Existing apps cannot be removed or increased.'
              : `Your ${durationDays}-day strict plan is locked. Only selected apps & domains are guarded.`
            : 'Draft saved. Hold the Lock button whenever you are ready to enforce it strictly.'
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const handleOpenAppPicker = () => {
    loadInstalledApps(true).catch(() => {});
    setShowAppPicker(true);
  };

  const handleCommit = async (lockNow: boolean) => {
    if (Object.keys(rules).length === 0 && !blockAllSocial && customDomains.length === 0) {
      Alert.alert(
        'Select at least one app or website',
        'Tap "Add Apps" to pick the apps you want to block or limit first.'
      );
      return;
    }

    if (lockNow && !isLocked && isAndroidNative) {
      const latestPerms = await refreshPermissions();
      if (!hasAllCoreProtections(latestPerms)) {
        openSetupWizard(
          'Turn on all 5 core protections (including Uninstall Guard and Focus Shield) before locking a strict plan so it cannot be deleted or bypassed.'
        );
        return;
      }
    }

    await executeCommit(lockNow);
  };

  const visibleRules = useMemo(() => {
    const map: Record<string, number> = {};
    for (const row of selectedAppRows) {
      map[row.packageName] = row.limitSec;
    }
    return map;
  }, [selectedAppRows]);

  const summaryText = useMemo(
    () =>
      buildPlainEnglishPlanSummary({
        durationDays,
        blockAllSocial,
        rules: visibleRules,
        appNamesByPackage: appNamesByPkg,
      }),
    [durationDays, blockAllSocial, visibleRules, appNamesByPkg]
  );

  const filteredPickerApps = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    return installedApps.filter((a) => {
      if (pickerFilter === 'social' && !a.isSocial) return false;
      return !q || a.name.toLowerCase().includes(q);
    });
  }, [installedApps, appSearch, pickerFilter]);

  const bedtimeHoursLocked = isLocked && routines.bedtimeEnabled;

  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Header
        title="Plan"
        subtitle={
          isLocked && existingPlan
            ? `Locked · ${formatDaysRemaining(existingPlan.remainingCommitmentMs)}`
            : 'Choose only the apps you want to limit'
        }
        menuItems={[
          {
            id: 'add-social',
            label: 'Add all installed social apps',
            subtitle: 'Quickly add Instagram, TikTok, X, etc.',
            onPress: handleAddAllInstalledSocialApps,
          },
          {
            id: 'sync-domains',
            label: 'Sync online social domain list',
            subtitle: `${snapshot.onlineDomainCount.toLocaleString()} domains · Study sites safe`,
            onPress: handleSyncOnlineList,
          },
          {
            id: 'websites',
            label: showWebSection ? 'Hide Website Blocking' : 'Website & Domain Shield',
            onPress: () => setShowWebSection((v) => !v),
          },
          {
            id: 'routines',
            label: showRoutinesSection ? 'Hide Sleep & Morning Locks' : 'Bedtime & Morning Locks',
            onPress: () => setShowRoutinesSection((v) => !v),
          },
        ]}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* Visual Locked Plan Progress Bar & Live Timer */}
        {isLocked && existingPlan && planProgress && (
          <Card variant="accent" padding="md" style={styles.gap}>
            <View style={styles.rowBetween}>
              <View style={styles.rowStart}>
                <LockIcon size={17} color={colors.primaryText} />
                <Text style={[styles.cardTitle, { color: colors.primaryText }]}>
                  Plan Locked · {formatDaysRemaining(existingPlan.remainingCommitmentMs)}
                </Text>
              </View>
              <Text style={[styles.monoBadge, { color: colors.primaryText }]}>
                {Math.round(planProgress.percent * 100)}%
              </Text>
            </View>
            <View style={{ marginTop: 10 }}>
              <ProgressBar
                progress={Math.max(0.03, planProgress.percent)}
                height={9}
                color={colors.primary}
              />
            </View>
            <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 8 }]}>
              Locked apps cannot be removed or given more time. You can still add new apps or lower limits.
            </Text>
          </Card>
        )}

        {/* Section 1: Selected Apps to Block or Limit */}
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            Selected Apps ({selectedAppRows.length})
          </Text>
          <TouchableOpacity
            onPress={handleOpenAppPicker}
            activeOpacity={0.75}
            style={[styles.addBtn, { backgroundColor: colors.primarySoft }]}
          >
            <PlusIcon size={14} color={colors.primaryText} />
            <Text style={[styles.addBtnText, { color: colors.primaryText }]}>Add Apps</Text>
          </TouchableOpacity>
        </View>

        {selectedAppRows.length === 0 ? (
          <Card padding="lg" style={styles.gap}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
              No apps selected yet
            </Text>
            <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 4 }]}>
              FocusBloom only blocks the exact apps you add here. Pick individual apps, or add all installed social media apps in one tap.
            </Text>
            <View style={[styles.rowStart, { marginTop: 14, gap: 10 }]}>
              <Button
                title="Pick Apps"
                onPress={handleOpenAppPicker}
                style={{ flex: 1 }}
              />
              <Button
                title="Add Social Apps"
                variant="secondary"
                onPress={handleAddAllInstalledSocialApps}
                style={{ flex: 1 }}
              />
            </View>
          </Card>
        ) : (
          <Card padding="sm" style={styles.gap}>
            {selectedAppRows.map((item, idx) => {
              const totalMins = Math.round(item.limitSec / 60);
              const hrs = Math.floor(totalMins / 60);
              const mins = totalMins % 60;
              const isExpanded = editingAppPkg === item.packageName;
              const maxLockedSec = getLockedMaxSecondsForApp(item.packageName);
              const maxLockedMins = maxLockedSec !== null ? Math.floor(maxLockedSec / 60) : 24 * 60;

              const canAdjustTime = !(item.isLockedRule && maxLockedMins === 0);
              const canManageRow = canAdjustTime || !item.isLockedNotifMuted;

              return (
                <View
                  key={item.packageName}
                  style={[
                    styles.appRuleRow,
                    idx > 0 && {
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: colors.border,
                    },
                  ]}
                >
                  <TouchableOpacity
                    activeOpacity={canManageRow ? 0.75 : 1}
                    onPress={() => {
                      if (!canManageRow) return;
                      Haptics.selectionAsync().catch(() => {});
                      setEditingAppPkg(isExpanded ? null : item.packageName);
                    }}
                    style={styles.rowBetween}
                  >
                    <View style={[styles.rowStart, { flex: 1, marginRight: 8 }]}>
                      <AppAvatar name={item.name} iconUri={item.icon} size={34} />
                      <View style={{ flex: 1 }}>
                        <Text
                          style={[styles.bodyMedium, { color: colors.textPrimary }]}
                          numberOfLines={1}
                        >
                          {item.name}
                        </Text>
                        <Text style={[styles.microSub, { color: colors.textMuted }]}>
                          {item.isLockedRule
                            ? maxLockedMins === 0
                              ? 'Locked blocked'
                              : item.usedSec > 0
                                ? `${formatDurationShort(item.usedSec)} used today · Max ${maxLockedMins}m`
                                : `Locked max ${maxLockedMins}m/day`
                            : item.usedSec > 0
                              ? `${formatDurationShort(item.usedSec)} used today`
                              : 'Tap menu to adjust or remove'}
                          {item.isNotifMuted ? ' · Notifs off' : ''}
                        </Text>
                      </View>
                    </View>

                    <View style={styles.rowStart}>
                      <View
                        style={[
                          styles.limitBadge,
                          {
                            backgroundColor:
                              totalMins === 0 ? colors.dangerSoft : colors.primarySoft,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.limitBadgeText,
                            {
                              color:
                                totalMins === 0 ? colors.dangerText : colors.primaryText,
                            },
                          ]}
                        >
                          {formatMinutesLabel(totalMins)}
                        </Text>
                      </View>

                      {canManageRow && (
                        <TouchableOpacity
                          onPress={() => {
                            Haptics.selectionAsync().catch(() => {});
                            setEditingAppPkg(isExpanded ? null : item.packageName);
                          }}
                          style={[
                            styles.removeIconBtn,
                            {
                              backgroundColor: isExpanded
                                ? colors.primarySoft
                                : colors.surfaceAlt,
                            },
                          ]}
                          accessibilityLabel={`Manage ${item.name}`}
                        >
                          <MenuIcon
                            size={15}
                            color={isExpanded ? colors.primaryText : colors.textSecondary}
                          />
                        </TouchableOpacity>
                      )}
                    </View>
                  </TouchableOpacity>

                  {/* Per-App Burger Menu Drawer: presets, exact custom picker, notifications toggle & remove */}
                  {isExpanded && canManageRow && (
                    <View style={styles.editorBox}>
                      {canAdjustTime && (
                        <>
                          <View style={[styles.quickChipsRow, { marginBottom: 12 }]}>
                            {[0, 15, 30, 60].map((m) => {
                              const disabledByLock = m > maxLockedMins;
                              const selected = totalMins === m;
                              return (
                                <TouchableOpacity
                                  key={m}
                                  disabled={disabledByLock}
                                  onPress={() => handleUpdateAppSeconds(item.packageName, m * 60)}
                                  style={[
                                    styles.quickChip,
                                    {
                                      backgroundColor: selected
                                        ? m === 0
                                          ? colors.danger
                                          : colors.primary
                                        : colors.surfaceAlt,
                                      opacity: disabledByLock ? 0.35 : 1,
                                    },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.quickChipText,
                                      {
                                        color: selected
                                          ? m === 0
                                            ? colors.onDanger
                                            : colors.onPrimary
                                          : colors.textPrimary,
                                      },
                                    ]}
                                  >
                                    {m === 0 ? 'Block' : `${m}m`}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>

                          {/* Type or Roll Exact Hours & Minutes */}
                          <TimeDurationPicker
                            compact
                            fields={[
                              {
                                key: 'hours',
                                label: 'Hours / day',
                                value: hrs,
                                min: 0,
                                max: Math.floor(maxLockedMins / 60),
                              },
                              {
                                key: 'minutes',
                                label: 'Min / day',
                                value: mins,
                                min: 0,
                                max:
                                  hrs === Math.floor(maxLockedMins / 60)
                                    ? maxLockedMins % 60
                                    : 59,
                              },
                            ]}
                            onChange={(k, v) => {
                              const nextH = k === 'hours' ? v : hrs;
                              const nextM = k === 'minutes' ? v : mins;
                              const nextTotalMins = Math.min(maxLockedMins, nextH * 60 + nextM);
                              handleUpdateAppSeconds(item.packageName, nextTotalMins * 60);
                            }}
                          />
                        </>
                      )}

                      {/* Per-App Notification Toggle (One-Way Irreversible Off Once Locked) */}
                      <View
                        style={[
                          styles.rowBetween,
                          {
                            marginTop: canAdjustTime ? 12 : 2,
                            paddingVertical: 10,
                            paddingHorizontal: 10,
                            borderRadius: 12,
                            backgroundColor: colors.surfaceAlt,
                          },
                        ]}
                      >
                        <View style={[styles.rowStart, { flex: 1, marginRight: 10 }]}>
                          <BellIcon
                            size={16}
                            color={item.isNotifMuted ? colors.dangerText : colors.primaryText}
                          />
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                              Allow notifications
                            </Text>
                            <Text style={[styles.microSub, { color: colors.textSecondary }]}>
                              {item.isLockedNotifMuted
                                ? 'Locked off until plan ends (irreversible).'
                                : item.isNotifMuted
                                  ? isLocked
                                    ? 'Pending · Hold "Apply Tighter Rules" below to lock notifications off.'
                                    : 'Muted · Turning off becomes irreversible once locked.'
                                  : isLocked
                                    ? 'Allowed · You can still turn this off (irreversible once saved).'
                                    : 'Allowed · Turn off to block notifications from this app.'}
                            </Text>
                          </View>
                        </View>
                        <ToggleSwitch
                          value={!item.isNotifMuted}
                          disabled={item.isLockedNotifMuted}
                          onValueChange={(allow) =>
                            handleToggleAppNotifications(item.packageName, allow)
                          }
                          accessibilityLabel={`Allow notifications for ${item.name}`}
                        />
                      </View>

                      {!item.isLockedRule && (
                        <TouchableOpacity
                          onPress={() => {
                            setEditingAppPkg(null);
                            handleRemoveApp(item.packageName);
                          }}
                          style={[
                            styles.rowStart,
                            {
                              marginTop: 12,
                              justifyContent: 'center',
                              paddingVertical: 9,
                              borderRadius: 12,
                              backgroundColor: colors.dangerSoft,
                            },
                          ]}
                        >
                          <TrashIcon size={14} color={colors.dangerText} />
                          <Text
                            style={[
                              styles.quickChipText,
                              { color: colors.dangerText },
                            ]}
                          >
                            Remove from Plan
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  )}
                </View>
              );
            })}
          </Card>
        )}

        {mutedNotifPkgs.length > 0 && !permissions.notificationAccess && (
          <Card variant="accent" padding="md" style={styles.gap}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={[styles.bodyMedium, { color: colors.primaryText }]}>
                  Enable Notification Access
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 2 }]}>
                  Required to silence notifications from the {mutedNotifPkgs.length}{' '}
                  {mutedNotifPkgs.length === 1 ? 'app' : 'apps'} you toggled off.
                </Text>
              </View>
              <Button
                title="Allow"
                size="sm"
                onPress={async () => {
                  await openNotificationAccessSettings();
                  await refreshPermissions();
                }}
              />
            </View>
          </Card>
        )}

        {/* Section 2: Collapsible Commitment Duration & Schedule */}
        <TouchableOpacity
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            setShowDurationSection((v) => !v);
          }}
          activeOpacity={0.75}
          style={[styles.accordionHeader, { backgroundColor: colors.surface }]}
        >
          <CalendarIcon size={18} color={colors.primaryText} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
              Commitment Duration
            </Text>
            <Text style={[styles.microSub, { color: colors.textMuted }]}>
              {durationDays} {durationDays === 1 ? 'day' : 'days'} ·{' '}
              {activeDays.length === 7 ? 'Every day' : `${activeDays.length} days/week`}
              {isLocked ? ' · Extend only' : ''}
            </Text>
          </View>
          <View style={{ transform: [{ rotate: showDurationSection ? '180deg' : '0deg' }] }}>
            <ChevronDownIcon size={18} color={colors.textMuted} />
          </View>
        </TouchableOpacity>

        {showDurationSection && (
          <Card padding="md" style={styles.accordionBody}>
            <Text style={[styles.caption, { color: colors.textSecondary, marginBottom: 12 }]}>
              Type or roll any number of days (1–365). Locked plans can only be extended, never shortened.
            </Text>

            <View style={[styles.quickChipsRow, { marginBottom: 12 }]}>
              {[1, 7, 14, 30, 90].map((d) => {
                const disabledByLock = isLocked && d < existingRemainingDays;
                const selected = durationDays === d;
                return (
                  <TouchableOpacity
                    key={d}
                    disabled={disabledByLock}
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      setDurationDays(d);
                      if (isLocked && d > existingRemainingDays) {
                        setDurationExplicitlyExtended(true);
                      }
                    }}
                    style={[
                      styles.quickChip,
                      {
                        backgroundColor: selected ? colors.primary : colors.surfaceAlt,
                        opacity: disabledByLock ? 0.35 : 1,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.quickChipText,
                        { color: selected ? colors.onPrimary : colors.textPrimary },
                      ]}
                    >
                      {d === 1 ? '1d' : `${d}d`}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TimeDurationPicker
              compact
              fields={[
                {
                  key: 'days',
                  label: 'Commitment Days',
                  value: durationDays,
                  min: isLocked ? existingRemainingDays : 1,
                  max: 365,
                },
              ]}
              onChange={(_, val) => {
                setDurationDays(val);
                if (isLocked && val > existingRemainingDays) {
                  setDurationExplicitlyExtended(true);
                }
              }}
            />

            <Text style={[styles.microSub, { color: colors.textMuted, marginTop: 14, marginBottom: 8 }]}>
              ACTIVE DAYS OF WEEK
            </Text>
            <View style={styles.weekdaysRow}>
              {WEEKDAYS.map((w) => {
                const on = activeDays.includes(w.id);
                return (
                  <TouchableOpacity
                    key={w.id}
                    onPress={() => handleToggleDay(w.id)}
                    style={[
                      styles.dayCircle,
                      {
                        backgroundColor: on ? colors.primary : colors.surfaceAlt,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.dayText,
                        { color: on ? colors.onPrimary : colors.textSecondary },
                      ]}
                    >
                      {w.short}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </Card>
        )}

        {/* Collapsible Section: Website & Online Social Domain Shield */}
        <TouchableOpacity
          onPress={() => setShowWebSection((v) => !v)}
          activeOpacity={0.75}
          style={[styles.accordionHeader, { backgroundColor: colors.surface }]}
        >
          <GlobeIcon size={18} color={colors.primaryText} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
              Website & Social Domain Shield
            </Text>
            <Text style={[styles.microSub, { color: colors.textMuted }]}>
              {customDomains.length} custom · {snapshot.onlineDomainCount.toLocaleString()} synced social domains (study sites safe)
            </Text>
          </View>
          <View style={{ transform: [{ rotate: showWebSection ? '180deg' : '0deg' }] }}>
            <ChevronDownIcon size={18} color={colors.textMuted} />
          </View>
        </TouchableOpacity>

        {showWebSection && (
          <Card padding="md" style={styles.accordionBody}>
            <View style={[styles.rowBetween, { marginBottom: 12 }]}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                  Also block all other social media
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary }]}>
                  Blocks unlisted social apps, lite clients, and 3,800+ synced social sites while keeping Google, Wikipedia, and study sites working.
                </Text>
              </View>
              <ToggleSwitch
                value={blockAllSocial}
                disabled={isLocked && Boolean(existingPlan?.blockAllSocial)}
                onValueChange={setBlockAllSocial}
                accessibilityLabel="Also block all other social media"
              />
            </View>

            <View style={[styles.rowBetween, { marginBottom: 12 }]}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                  On-Device Website Shield
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary }]}>
                  Filters blocked social websites locally across every browser while study sites stay fast.
                </Text>
              </View>
              <ToggleSwitch
                value={networkDnsShield}
                disabled={isLocked && Boolean(existingPlan?.networkDnsShieldEnabled)}
                onValueChange={handleToggleDnsShield}
                accessibilityLabel="On-Device Website Shield"
              />
            </View>

            <Button
              title={syncingDomains ? 'Syncing Social Domains...' : 'Sync Online Social Domain List'}
              variant="secondary"
              size="sm"
              loading={syncingDomains}
              onPress={handleSyncOnlineList}
              fullWidth
              style={{ marginBottom: 14 }}
            />

            <View style={styles.domainInputRow}>
              <TextInput
                value={domainInput}
                onChangeText={setDomainInput}
                placeholder="Add website (e.g. twitch.tv)"
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                onSubmitEditing={handleAddDomain}
                style={[
                  styles.domainInput,
                  { backgroundColor: colors.surfaceAlt, color: colors.textPrimary },
                ]}
              />
              <Button title="Add" size="sm" onPress={handleAddDomain} />
            </View>

            {customDomains.length > 0 && (
              <View style={styles.chipWrap}>
                {customDomains.map((dom) => {
                  const lockedDom = Boolean(isLocked && existingPlan?.customBlockedDomains.includes(dom));
                  return (
                    <View
                      key={dom}
                      style={[styles.domainChip, { backgroundColor: colors.surfaceAlt }]}
                    >
                      <Text style={[styles.domainChipText, { color: colors.textPrimary }]}>{dom}</Text>
                      {!lockedDom && (
                        <TouchableOpacity
                          onPress={() => handleRemoveDomain(dom)}
                          hitSlop={8}
                          accessibilityLabel={`Remove ${dom}`}
                        >
                          <Text style={{ color: colors.textMuted, fontWeight: '700', marginLeft: 6 }}>
                            ×
                          </Text>
                        </TouchableOpacity>
                      )}
                    </View>
                  );
                })}
              </View>
            )}
          </Card>
        )}

        {/* Collapsible Section: Sleep & Morning Locks */}
        <TouchableOpacity
          onPress={() => setShowRoutinesSection((v) => !v)}
          activeOpacity={0.75}
          style={[styles.accordionHeader, { backgroundColor: colors.surface }]}
        >
          <MoonIcon size={18} color={colors.primaryText} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
              Bedtime & Morning Locks
            </Text>
            <Text style={[styles.microSub, { color: colors.textMuted }]}>
              {routines.bedtimeEnabled
                ? `Bedtime ${formatMinutesOfDay(routines.bedtimeStartMin)}–${formatMinutesOfDay(routines.bedtimeEndMin)}`
                : 'Off'}{' '}
              · Morning lock {routines.morningLockEnabled ? 'On' : 'Off'}
            </Text>
          </View>
          <View style={{ transform: [{ rotate: showRoutinesSection ? '180deg' : '0deg' }] }}>
            <ChevronDownIcon size={18} color={colors.textMuted} />
          </View>
        </TouchableOpacity>

        {showRoutinesSection && (
          <Card padding="md" style={styles.accordionBody}>
            <View style={[styles.rowBetween, { marginBottom: 10 }]}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                  Bedtime Wind-Down Lock
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary }]}>
                  Locks blocked apps automatically during sleep hours.
                </Text>
              </View>
              <ToggleSwitch
                value={routines.bedtimeEnabled}
                disabled={bedtimeHoursLocked}
                onValueChange={(v) => handleUpdateRoutine({ bedtimeEnabled: v })}
                accessibilityLabel="Bedtime Wind-Down Lock"
              />
            </View>

            {routines.bedtimeEnabled && (
              <View style={{ gap: 10, marginBottom: 14 }}>
                <Text style={[styles.microSub, { color: colors.textMuted }]}>SLEEP START (24H)</Text>
                <TimeDurationPicker
                  compact
                  disabled={bedtimeHoursLocked}
                  fields={[
                    {
                      key: 'hours',
                      label: 'Start Hr',
                      value: Math.floor(routines.bedtimeStartMin / 60),
                      min: 0,
                      max: 23,
                    },
                    {
                      key: 'minutes',
                      label: 'Start Min',
                      value: routines.bedtimeStartMin % 60,
                      min: 0,
                      max: 59,
                      step: 5,
                    },
                  ]}
                  onChange={(k, v) => {
                    const h = k === 'hours' ? v : Math.floor(routines.bedtimeStartMin / 60);
                    const m = k === 'minutes' ? v : routines.bedtimeStartMin % 60;
                    handleUpdateRoutine({ bedtimeStartMin: h * 60 + m });
                  }}
                />
                <Text style={[styles.microSub, { color: colors.textMuted }]}>WAKE END (24H)</Text>
                <TimeDurationPicker
                  compact
                  disabled={bedtimeHoursLocked}
                  fields={[
                    {
                      key: 'hours',
                      label: 'End Hr',
                      value: Math.floor(routines.bedtimeEndMin / 60),
                      min: 0,
                      max: 23,
                    },
                    {
                      key: 'minutes',
                      label: 'End Min',
                      value: routines.bedtimeEndMin % 60,
                      min: 0,
                      max: 59,
                      step: 5,
                    },
                  ]}
                  onChange={(k, v) => {
                    const h = k === 'hours' ? v : Math.floor(routines.bedtimeEndMin / 60);
                    const m = k === 'minutes' ? v : routines.bedtimeEndMin % 60;
                    handleUpdateRoutine({ bedtimeEndMin: h * 60 + m });
                  }}
                />
              </View>
            )}

            <View style={styles.rowBetween}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                  Morning Routine Lock
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary }]}>
                  Keeps distractions locked until you finish a wake-up alarm mission or first focus session.
                </Text>
              </View>
              <ToggleSwitch
                value={routines.morningLockEnabled}
                disabled={isLocked && routines.morningLockEnabled}
                onValueChange={(v) => handleUpdateRoutine({ morningLockEnabled: v })}
                accessibilityLabel="Morning Routine Lock"
              />
            </View>
          </Card>
        )}

        {/* Collapsible Advanced Lock Option */}
        <TouchableOpacity
          onPress={() => setShowAdvancedSection((v) => !v)}
          activeOpacity={0.75}
          style={[styles.accordionHeader, { backgroundColor: colors.surface }]}
        >
          <LockIcon size={18} color={colors.textSecondary} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
              Advanced Lock Options
            </Text>
            <Text style={[styles.microSub, { color: colors.textMuted }]}>
              Update freeze while locked
            </Text>
          </View>
          <View style={{ transform: [{ rotate: showAdvancedSection ? '180deg' : '0deg' }] }}>
            <ChevronDownIcon size={18} color={colors.textMuted} />
          </View>
        </TouchableOpacity>

        {showAdvancedSection && (
          <Card padding="md" style={styles.accordionBody}>
            <View style={styles.rowBetween}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                  Freeze app updates while locked
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary }]}>
                  Defers FocusBloom self-updates until your commitment ends.
                </Text>
              </View>
              <ToggleSwitch
                value={freezeUpdates}
                disabled={isLocked && Boolean(existingPlan?.freezeUpdatesWhileLocked)}
                onValueChange={setFreezeUpdates}
                accessibilityLabel="Freeze app updates while locked"
              />
            </View>
          </Card>
        )}

        {/* Plain-English Summary + Hold-to-Lock */}
        <Card variant="subtle" padding="md" style={{ marginTop: 14, marginBottom: 14 }}>
          <Text style={[styles.microSub, { color: colors.textMuted, marginBottom: 4 }]}>
            COMMITMENT SUMMARY
          </Text>
          <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>{summaryText}</Text>
        </Card>

        {!isLocked && (
          <Button
            title="Save Draft (Not Locked Yet)"
            variant="outline"
            loading={saving}
            onPress={() => handleCommit(false)}
            fullWidth
            style={{ marginBottom: 10 }}
          />
        )}

        <HoldToLockButton
          label={
            isLocked
              ? 'Hold 2s to Apply Tighter Rules'
              : `Hold 2s to Lock ${durationDays}-Day Strict Plan`
          }
          holdingLabel="Keep holding to lock strictly..."
          durationMs={2000}
          disabled={saving}
          onComplete={() => handleCommit(true)}
        />
      </ScrollView>

      {/* Searchable & Filterable App Picker Modal */}
      <Modal
        visible={showAppPicker}
        animationType="slide"
        onRequestClose={() => {
          setPickerCustomPkg(null);
          setShowAppPicker(false);
        }}
      >
        <View
          style={[
            styles.pickerModal,
            {
              backgroundColor: colors.background,
              paddingTop: Math.max(insets.top, 16) + 10,
              paddingBottom: Math.max(insets.bottom, 16),
            },
          ]}
        >
          <View style={styles.pickerHeader}>
            <Text style={[styles.pickerTitle, { color: colors.textPrimary }]}>Select Apps</Text>
            <Button
              title="Done"
              size="sm"
              onPress={() => {
                setPickerCustomPkg(null);
                setShowAppPicker(false);
              }}
            />
          </View>

          <TextInput
            value={appSearch}
            onChangeText={setAppSearch}
            placeholder="Search installed apps..."
            placeholderTextColor={colors.textMuted}
            style={[
              styles.searchInput,
              { backgroundColor: colors.surface, color: colors.textPrimary },
            ]}
          />

          <View style={styles.filterRow}>
            {(['all', 'social'] as const).map((f) => {
              const active = pickerFilter === f;
              return (
                <TouchableOpacity
                  key={f}
                  onPress={() => setPickerFilter(f)}
                  style={[
                    styles.filterChip,
                    { backgroundColor: active ? colors.primary : colors.surface },
                  ]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      { color: active ? colors.onPrimary : colors.textSecondary },
                    ]}
                  >
                    {f === 'all' ? 'All Installed Apps' : 'Social Media Only'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <ScrollView
            contentContainerStyle={{ paddingBottom: 40 }}
            keyboardShouldPersistTaps="handled"
          >
            {filteredPickerApps.length === 0 ? (
              <Card padding="lg" style={{ marginTop: 10 }}>
                <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>
                  No matching apps found
                </Text>
                <Text style={[styles.caption, { color: colors.textSecondary, marginTop: 4 }]}>
                  {appSearch.trim()
                    ? `No installed app matched "${appSearch.trim()}". Try clearing your search or switching to All Installed Apps.`
                    : 'No apps found in this filter.'}
                </Text>
              </Card>
            ) : (
              filteredPickerApps.map((app) => {
                const alreadyAdded = app.packageName in rules;
                const lockedApp = Boolean(isLocked && existingPlan && app.packageName in existingPlan.rules);
                const maxLockedSec = getLockedMaxSecondsForApp(app.packageName);
                const maxLockedMins = maxLockedSec !== null ? Math.floor(maxLockedSec / 60) : 24 * 60;
                const defaultAddSec = maxLockedSec !== null ? Math.min(30 * 60, maxLockedSec) : 30 * 60;
                const curMins = alreadyAdded ? Math.round((rules[app.packageName] ?? 0) / 60) : Math.round(defaultAddSec / 60);
                const curHrs = Math.floor(curMins / 60);
                const curRemMins = curMins % 60;
                const isCustomOpen = pickerCustomPkg === app.packageName;
                const isCustomSelected = ![0, 15, 30, 45, 60].includes(curMins);
                return (
                  <View
                    key={app.packageName}
                    style={[
                      styles.pickerRowWrap,
                      { borderBottomColor: colors.border, opacity: lockedApp ? 0.55 : 1 },
                    ]}
                  >
                    <TouchableOpacity
                      disabled={lockedApp}
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        if (alreadyAdded) {
                          handleRemoveApp(app.packageName);
                        } else {
                          setRules((prev) => ({ ...prev, [app.packageName]: defaultAddSec }));
                        }
                      }}
                      style={styles.pickerRowInner}
                    >
                      <AppAvatar name={app.name} iconUri={app.icon} size={36} />
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.bodyMedium, { color: colors.textPrimary }]}>
                          {app.name}
                        </Text>
                        <Text style={[styles.microSub, { color: colors.textMuted }]}>
                          {alreadyAdded
                            ? `Daily limit: ${formatMinutesLabel(curMins)}`
                            : app.isSocial
                              ? 'Social media'
                              : 'Installed app'}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.pickerStatusPill,
                          {
                            backgroundColor: alreadyAdded ? colors.primarySoft : colors.surface,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: '600',
                            color: alreadyAdded ? colors.primaryText : colors.textSecondary,
                          }}
                        >
                          {lockedApp ? 'Locked' : alreadyAdded ? 'Added' : 'Add'}
                        </Text>
                      </View>
                    </TouchableOpacity>

                    {alreadyAdded && !lockedApp && (
                      <>
                        <View style={[styles.quickChipsRow, { marginTop: 8, paddingLeft: 48 }]}>
                          {[0, 15, 30, 45, 60].map((m) => {
                            const disabledByLock = m > maxLockedMins;
                            const selected = curMins === m;
                            return (
                              <TouchableOpacity
                                key={m}
                                disabled={disabledByLock}
                                onPress={() => handleUpdateAppSeconds(app.packageName, m * 60)}
                                style={[
                                  styles.quickChip,
                                  {
                                    backgroundColor: selected
                                      ? m === 0
                                        ? colors.danger
                                        : colors.primary
                                      : colors.surface,
                                    opacity: disabledByLock ? 0.35 : 1,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.quickChipText,
                                    {
                                      color: selected
                                        ? m === 0
                                          ? colors.onDanger
                                          : colors.onPrimary
                                        : colors.textPrimary,
                                    },
                                  ]}
                                >
                                  {m === 0 ? 'Block' : `${m}m`}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                          <TouchableOpacity
                            disabled={maxLockedMins === 0}
                            onPress={() => {
                              Haptics.selectionAsync().catch(() => {});
                              setPickerCustomPkg(isCustomOpen ? null : app.packageName);
                            }}
                            style={[
                              styles.quickChip,
                              {
                                backgroundColor: isCustomSelected
                                  ? colors.primary
                                  : isCustomOpen
                                    ? colors.primarySoft
                                    : colors.surface,
                                opacity: maxLockedMins === 0 ? 0.35 : 1,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.quickChipText,
                                {
                                  color: isCustomSelected
                                    ? colors.onPrimary
                                    : isCustomOpen
                                      ? colors.primaryText
                                      : colors.textSecondary,
                                },
                              ]}
                            >
                              {isCustomOpen ? 'Hide Custom' : 'Custom'}
                            </Text>
                          </TouchableOpacity>
                        </View>

                        {isCustomOpen && (
                          <View style={styles.pickerCustomBox}>
                            <TimeDurationPicker
                              compact
                              fields={[
                                {
                                  key: 'hours',
                                  label: 'Hours / day',
                                  value: curHrs,
                                  min: 0,
                                  max: Math.floor(maxLockedMins / 60),
                                },
                                {
                                  key: 'minutes',
                                  label: 'Min / day',
                                  value: curRemMins,
                                  min: 0,
                                  max:
                                    curHrs === Math.floor(maxLockedMins / 60)
                                      ? maxLockedMins % 60
                                      : 59,
                                },
                              ]}
                              onChange={(k, v) => {
                                const nextH = k === 'hours' ? v : curHrs;
                                const nextM = k === 'minutes' ? v : curRemMins;
                                const nextTotalMins = Math.min(maxLockedMins, nextH * 60 + nextM);
                                handleUpdateAppSeconds(app.packageName, nextTotalMins * 60);
                              }}
                            />
                          </View>
                        )}
                      </>
                    )}
                  </View>
                );
              })
            )}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 16, paddingBottom: 36 },
  gap: { marginBottom: 14 },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowStart: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  sectionTitle: { fontSize: 16, fontWeight: '600' },
  cardTitle: { fontSize: 15, fontWeight: '600' },
  bodyMedium: { fontSize: 14, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18 },
  microSub: { fontSize: 11, marginTop: 2 },
  monoBadge: { fontSize: 13, fontWeight: '700' },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  addBtnText: { fontSize: 13, fontWeight: '600' },
  appRuleRow: { paddingVertical: 12, paddingHorizontal: 6 },
  limitBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  limitBadgeText: { fontSize: 12, fontWeight: '600' },
  removeIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editorBox: { marginTop: 12, gap: 10 },
  quickChipsRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  quickChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  quickChipText: { fontSize: 12, fontWeight: '600' },
  weekdaysRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 6 },
  dayCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dayText: { fontSize: 13, fontWeight: '600' },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 15,
    borderRadius: 20,
    marginBottom: 10,
  },
  accordionBody: { marginBottom: 12, marginTop: -4 },
  domainInputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  domainInput: {
    flex: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  domainChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  domainChipText: { fontSize: 13, fontWeight: '500' },
  pickerModal: { flex: 1, paddingTop: 48, paddingHorizontal: 16 },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  pickerTitle: { fontSize: 22, fontWeight: '600' },
  searchInput: {
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    marginBottom: 10,
  },
  filterRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  filterChip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999 },
  filterChipText: { fontSize: 13, fontWeight: '600' },
  pickerRowWrap: {
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerRowInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  pickerStatusPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  pickerCustomBox: { marginTop: 10 },
});
