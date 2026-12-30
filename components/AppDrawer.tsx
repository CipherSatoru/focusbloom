import React, { useState } from 'react';
import {
  View,
  Text,
  Modal,
  Pressable,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { useStore } from '@/store';
import type { ThemeMode } from '@/types';
import {
  ShieldIcon,
  GlobeIcon,
  DownloadIcon,
  HelpCircleIcon,
  SettingsIcon,
  XIcon,
  ChevronRightIcon,
  SproutStageSvg,
} from '@/components/icons/Icons';
import { computeShieldLevel, getBotanicalRank } from '@/utils/progression';
import { syncOnlineSocialDomains } from '@/native/FocusNative';

export const AppDrawer: React.FC = () => {
  const { colors, theme, themeMode: mode, setThemeMode: setMode } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const drawerOpen = useStore((s) => s.drawerOpen);
  const setDrawerOpen = useStore((s) => s.setDrawerOpen);
  const setGuideModalOpen = useStore((s) => s.setGuideModalOpen);
  const permissions = useStore((s) => s.permissions);
  const snapshot = useStore((s) => s.snapshot);
  const updateInfo = useStore((s) => s.updateInfo);
  const autoUpdateStatus = useStore((s) => s.autoUpdateStatus);
  const hydrateFromNative = useStore((s) => s.hydrateFromNative);
  const [syncingDomains, setSyncingDomains] = useState(false);

  const shield = computeShieldLevel(permissions);
  const rank = getBotanicalRank(snapshot.totalXp);

  const closeAndNavigate = (route: '/settings' | '/' | '/plan' | '/focus' | '/progress') => {
    setDrawerOpen(false);
    Haptics.selectionAsync().catch(() => {});
    if (route === '/settings') {
      router.push(route);
    } else {
      router.navigate(route);
    }
  };

  const handleSyncDomains = async () => {
    setSyncingDomains(true);
    try {
      const res = await syncOnlineSocialDomains();
      await hydrateFromNative();
      Alert.alert(res.success ? 'Social Blocklist Updated' : 'Sync Notice', res.message);
    } finally {
      setSyncingDomains(false);
    }
  };

  const themes: Array<{ id: ThemeMode; label: string }> = [
    { id: 'system', label: 'Auto' },
    { id: 'light', label: 'Light' },
    { id: 'dark', label: 'Dark' },
  ];

  return (
    <Modal
      visible={drawerOpen}
      transparent
      animationType="fade"
      onRequestClose={() => setDrawerOpen(false)}
    >
      <View style={styles.root}>
        <View
          style={[
            styles.panel,
            {
              backgroundColor: colors.surfaceElevated,
              paddingTop: Math.max(insets.top, 16) + 8,
              paddingBottom: Math.max(insets.bottom, 16) + 8,
              borderRightColor: colors.border,
            },
          ]}
        >
          {/* Brand Header */}
          <View style={styles.topRow}>
            <View style={styles.brandRow}>
              <View style={[styles.brandBadge, { backgroundColor: colors.primarySoft }]}>
                <SproutStageSvg
                  level={rank.stageIndex + 1}
                  size={24}
                  primaryColor={colors.primaryText}
                  accentColor={colors.primary}
                />
              </View>
              <View>
                <Text
                  style={[
                    styles.brandTitle,
                    { color: colors.textPrimary, fontFamily: theme.typography.title.fontFamily },
                  ]}
                >
                  FocusBloom
                </Text>
                <Text style={[styles.brandSub, { color: colors.textMuted }]}>
                  Lv.{rank.level} · {rank.name}
                </Text>
              </View>
            </View>
            <TouchableOpacity
              onPress={() => setDrawerOpen(false)}
              style={[styles.closeBtn, { backgroundColor: colors.surface }]}
            >
              <XIcon size={18} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollContent}>
            <Text style={[styles.sectionLabel, { color: colors.textMuted }]}>PROTECTION & SYSTEM</Text>

            <TouchableOpacity
              onPress={() => closeAndNavigate('/settings')}
              activeOpacity={0.75}
              style={[styles.navRow, { backgroundColor: colors.surface }]}
            >
              <ShieldIcon
                size={20}
                color={shield.level === 'setup' ? colors.warningText : colors.primaryText}
              />
              <View style={styles.navTextWrap}>
                <Text style={[styles.navTitle, { color: colors.textPrimary }]}>
                  Protection & Permissions
                </Text>
                <Text style={[styles.navSub, { color: colors.textMuted }]}>
                  {shield.label} · {shield.activeCount}/{shield.totalCore} core active
                </Text>
              </View>
              <ChevronRightIcon size={16} color={colors.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleSyncDomains}
              disabled={syncingDomains}
              activeOpacity={0.75}
              style={[styles.navRow, { backgroundColor: colors.surface }]}
            >
              <GlobeIcon size={20} color={colors.primaryText} />
              <View style={styles.navTextWrap}>
                <Text style={[styles.navTitle, { color: colors.textPrimary }]}>
                  {syncingDomains ? 'Syncing Social Domains...' : 'Online Social Blocklist'}
                </Text>
                <Text style={[styles.navSub, { color: colors.textMuted }]}>
                  {snapshot.onlineDomainCount > 0
                    ? `${snapshot.onlineDomainCount.toLocaleString()} domains · Study sites safe`
                    : 'Tap to download 3,800+ social domains'}
                </Text>
              </View>
              <ChevronRightIcon size={16} color={colors.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => closeAndNavigate('/settings')}
              activeOpacity={0.75}
              style={[styles.navRow, { backgroundColor: colors.surface }]}
            >
              <DownloadIcon size={20} color={colors.primaryText} />
              <View style={styles.navTextWrap}>
                <Text style={[styles.navTitle, { color: colors.textPrimary }]}>
                  App Updates
                </Text>
                <Text style={[styles.navSub, { color: colors.textMuted }]}>
                  {autoUpdateStatus.hasReadyApk
                    ? `v${autoUpdateStatus.readyVersionName} downloaded · Tap to install`
                    : updateInfo?.updateAvailable
                      ? `v${updateInfo.latestVersion} available`
                      : autoUpdateStatus.autoUpdateEnabled
                        ? 'Auto-download enabled · Up to date'
                        : 'Check for new releases'}
                </Text>
              </View>
              <ChevronRightIcon size={16} color={colors.textMuted} />
            </TouchableOpacity>

            <Text style={[styles.sectionLabel, { color: colors.textMuted, marginTop: 18 }]}>
              HELP & APPEARANCE
            </Text>

            <TouchableOpacity
              onPress={() => {
                setDrawerOpen(false);
                setGuideModalOpen(true);
              }}
              activeOpacity={0.75}
              style={[styles.navRow, { backgroundColor: colors.surface }]}
            >
              <HelpCircleIcon size={20} color={colors.primaryText} />
              <View style={styles.navTextWrap}>
                <Text style={[styles.navTitle, { color: colors.textPrimary }]}>
                  Interactive App Guide
                </Text>
                <Text style={[styles.navSub, { color: colors.textMuted }]}>
                  Step-by-step setup & how locking works
                </Text>
              </View>
              <ChevronRightIcon size={16} color={colors.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                setDrawerOpen(false);
                useStore.getState().setRestrictedGuideOpen(true);
              }}
              activeOpacity={0.75}
              style={[styles.navRow, { backgroundColor: colors.surface }]}
            >
              <ShieldIcon size={20} color={colors.warningText} />
              <View style={styles.navTextWrap}>
                <Text style={[styles.navTitle, { color: colors.textPrimary }]}>
                  Allow Restricted Settings Guide
                </Text>
                <Text style={[styles.navSub, { color: colors.textMuted }]}>
                  Fix greyed-out Accessibility on Android 13–15
                </Text>
              </View>
              <ChevronRightIcon size={16} color={colors.textMuted} />
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => closeAndNavigate('/settings')}
              activeOpacity={0.75}
              style={[styles.navRow, { backgroundColor: colors.surface }]}
            >
              <SettingsIcon size={20} color={colors.textSecondary} />
              <View style={styles.navTextWrap}>
                <Text style={[styles.navTitle, { color: colors.textPrimary }]}>
                  All Settings & Advanced Lock
                </Text>
                <Text style={[styles.navSub, { color: colors.textMuted }]}>
                  Uninstall Guard, domain shield & optional PC lock
                </Text>
              </View>
              <ChevronRightIcon size={16} color={colors.textMuted} />
            </TouchableOpacity>

            {/* Theme Segmented Control */}
            <View style={[styles.themeCard, { backgroundColor: colors.surface }]}>
              <Text style={[styles.themeTitle, { color: colors.textPrimary }]}>Theme</Text>
              <View style={[styles.themePills, { backgroundColor: colors.surfaceAlt }]}>
                {themes.map((t) => {
                  const selected = mode === t.id;
                  return (
                    <TouchableOpacity
                      key={t.id}
                      onPress={() => {
                        Haptics.selectionAsync().catch(() => {});
                        setMode(t.id);
                      }}
                      style={[
                        styles.themePill,
                        selected && { backgroundColor: colors.primary },
                      ]}
                    >
                      <Text
                        style={[
                          styles.themePillText,
                          { color: selected ? colors.onPrimary : colors.textSecondary },
                        ]}
                      >
                        {t.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </ScrollView>
        </View>

        <Pressable
          style={[styles.scrim, { backgroundColor: colors.scrim }]}
          onPress={() => setDrawerOpen(false)}
        />
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    flexDirection: 'row',
  },
  panel: {
    width: '82%',
    maxWidth: 330,
    paddingHorizontal: 16,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  scrim: {
    flex: 1,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  brandBadge: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    fontSize: 19,
    fontWeight: '600',
  },
  brandSub: {
    fontSize: 12,
    marginTop: 1,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingBottom: 24,
    gap: 8,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.8,
    marginBottom: 4,
    marginLeft: 4,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 18,
    gap: 12,
  },
  navTextWrap: {
    flex: 1,
  },
  navTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  navSub: {
    fontSize: 12,
    marginTop: 2,
  },
  themeCard: {
    marginTop: 10,
    padding: 14,
    borderRadius: 18,
    gap: 10,
  },
  themeTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  themePills: {
    flexDirection: 'row',
    borderRadius: 999,
    padding: 4,
    gap: 4,
  },
  themePill: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 999,
    alignItems: 'center',
  },
  themePillText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
