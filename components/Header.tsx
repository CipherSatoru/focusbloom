import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Modal,
  Pressable,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';
import { useStore } from '@/store';
import {
  MenuIcon,
  MoreVerticalIcon,
  ChevronLeftIcon,
} from '@/components/icons/Icons';

export interface OverflowMenuItem {
  id: string;
  label: string;
  subtitle?: string;
  destructive?: boolean;
  onPress: () => void;
}

interface HeaderProps {
  title: string;
  subtitle?: string;
  showBack?: boolean;
  onBack?: () => void;
  rightSlot?: React.ReactNode;
  menuItems?: OverflowMenuItem[];
}

export const Header: React.FC<HeaderProps> = ({
  title,
  subtitle,
  showBack = false,
  onBack,
  rightSlot,
  menuItems,
}) => {
  const { colors, theme } = useTheme();
  const insets = useSafeAreaInsets();
  const setDrawerOpen = useStore((s) => s.setDrawerOpen);
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <View
      style={[
        styles.wrapper,
        {
          paddingTop: Math.max(insets.top, 12) + 6,
          backgroundColor: colors.background,
        },
      ]}
    >
      <View style={styles.row}>
        <TouchableOpacity
          onPress={() => {
            Haptics.selectionAsync().catch(() => {});
            if (showBack && onBack) {
              onBack();
            } else {
              setDrawerOpen(true);
            }
          }}
          activeOpacity={0.7}
          style={[styles.iconBtn, { backgroundColor: colors.surface }]}
          accessibilityLabel={showBack ? 'Go back' : 'Open menu'}
        >
          {showBack ? (
            <ChevronLeftIcon size={20} color={colors.textPrimary} />
          ) : (
            <MenuIcon size={20} color={colors.textPrimary} />
          )}
        </TouchableOpacity>

        <View style={styles.titleWrap}>
          <Text
            style={[
              styles.title,
              { color: colors.textPrimary, fontFamily: theme.typography.title.fontFamily },
            ]}
            numberOfLines={1}
          >
            {title}
          </Text>
          {subtitle ? (
            <Text style={[styles.subtitle, { color: colors.textMuted }]} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
        </View>

        <View style={styles.rightWrap}>
          {rightSlot}
          {menuItems && menuItems.length > 0 && (
            <TouchableOpacity
              onPress={() => {
                Haptics.selectionAsync().catch(() => {});
                setMenuOpen(true);
              }}
              activeOpacity={0.7}
              style={[styles.iconBtn, { backgroundColor: colors.surface }]}
              accessibilityLabel="More options"
            >
              <MoreVerticalIcon size={19} color={colors.textPrimary} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* Overflow 3-dot dropdown menu */}
      <Modal
        visible={menuOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuOpen(false)}
      >
        <Pressable style={[styles.backdrop, { backgroundColor: colors.scrim }]} onPress={() => setMenuOpen(false)}>
          <View
            style={[
              styles.dropdown,
              {
                top: Math.max(insets.top, 12) + 56,
                backgroundColor: colors.surfaceElevated,
                borderColor: colors.border,
              },
            ]}
          >
            {(menuItems || []).map((item, idx) => (
              <TouchableOpacity
                key={item.id}
                onPress={() => {
                  setMenuOpen(false);
                  Haptics.selectionAsync().catch(() => {});
                  item.onPress();
                }}
                activeOpacity={0.7}
                style={[
                  styles.dropdownItem,
                  idx > 0 && { borderTopWidth: 1, borderTopColor: colors.border },
                ]}
              >
                <Text
                  style={[
                    styles.dropdownLabel,
                    {
                      color: item.destructive ? colors.dangerText : colors.textPrimary,
                      fontFamily: theme.typography.bodyMedium.fontFamily,
                    },
                  ]}
                >
                  {item.label}
                </Text>
                {item.subtitle ? (
                  <Text style={[styles.dropdownSub, { color: colors.textMuted }]}>
                    {item.subtitle}
                  </Text>
                ) : null}
              </TouchableOpacity>
            ))}
          </View>
        </Pressable>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 16,
    paddingBottom: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleWrap: {
    flex: 1,
  },
  title: {
    fontSize: 20,
    fontWeight: '600',
    letterSpacing: -0.2,
  },
  subtitle: {
    fontSize: 12,
    marginTop: 1,
  },
  rightWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  backdrop: {
    flex: 1,
  },
  dropdown: {
    position: 'absolute',
    right: 16,
    minWidth: 230,
    maxWidth: 290,
    borderRadius: 18,
    borderWidth: 1,
    overflow: 'hidden',
    elevation: 8,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
  },
  dropdownItem: {
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  dropdownLabel: {
    fontSize: 14,
    fontWeight: '500',
  },
  dropdownSub: {
    fontSize: 12,
    marginTop: 2,
  },
});
