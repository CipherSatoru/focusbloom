import React, { useEffect, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useTheme } from '@/theme/ThemeProvider';

export interface DurationFieldConfig {
  key: 'days' | 'hours' | 'minutes' | 'seconds';
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
}

interface TimeDurationPickerProps {
  fields: DurationFieldConfig[];
  onChange: (key: 'days' | 'hours' | 'minutes' | 'seconds', nextValue: number) => void;
  disabled?: boolean;
  compact?: boolean;
}

/**
 * Tactile dual-mode duration picker:
 * - Tap any number box to TYPE an exact value directly (days, hours, minutes, seconds)
 * - Or tap/hold - / + buttons to roll values up/down smoothly
 * - Strictly enforces `min` and `max` bounds (e.g., locked plans prevent raising limits)
 */
export const TimeDurationPicker: React.FC<TimeDurationPickerProps> = ({
  fields,
  onChange,
  disabled = false,
  compact = false,
}) => {
  const { colors, theme } = useTheme();
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const f of fields) {
      next[f.key] = String(f.value);
    }
    setDrafts(next);
  }, [fields.map((f) => `${f.key}:${f.value}`).join('|')]);

  const clampAndCommit = (field: DurationFieldConfig, rawNum: number) => {
    const min = field.min ?? 0;
    const max = field.max ?? 999;
    const clamped = Math.max(min, Math.min(max, Math.floor(Number.isFinite(rawNum) ? rawNum : min)));
    setDrafts((prev) => ({ ...prev, [field.key]: String(clamped) }));
    if (clamped !== field.value) {
      Haptics.selectionAsync().catch(() => {});
      onChange(field.key, clamped);
    }
  };

  return (
    <View style={[styles.row, compact && styles.rowCompact]}>
      {fields.map((field) => {
        const min = field.min ?? 0;
        const max = field.max ?? 999;
        const step = field.step ?? 1;
        const canDec = !disabled && field.value > min;
        const canInc = !disabled && field.value < max;

        return (
          <View
            key={field.key}
            style={[
              styles.unitBox,
              compact && styles.unitBoxCompact,
              { backgroundColor: colors.surfaceAlt },
            ]}
          >
            <Text style={[styles.unitLabel, { color: colors.textMuted }]}>{field.label}</Text>
            <View style={styles.controlRow}>
              <TouchableOpacity
                disabled={!canDec}
                onPress={() => clampAndCommit(field, field.value - step)}
                activeOpacity={0.7}
                style={[
                  styles.stepBtn,
                  compact && styles.stepBtnCompact,
                  { backgroundColor: colors.surfaceElevated, opacity: canDec ? 1 : 0.35 },
                ]}
              >
                <Text style={[styles.stepText, { color: colors.textPrimary }]}>−</Text>
              </TouchableOpacity>

              <TextInput
                value={drafts[field.key] ?? String(field.value)}
                editable={!disabled}
                keyboardType="number-pad"
                selectTextOnFocus
                maxLength={3}
                onChangeText={(txt) => {
                  const digits = txt.replace(/[^0-9]/g, '');
                  setDrafts((prev) => ({ ...prev, [field.key]: digits }));
                  if (digits.length > 0) {
                    const n = parseInt(digits, 10);
                    if (!Number.isNaN(n) && n >= min && n <= max) {
                      onChange(field.key, n);
                    }
                  }
                }}
                onBlur={() => {
                  const parsed = parseInt(drafts[field.key] || '', 10);
                  clampAndCommit(field, Number.isNaN(parsed) ? min : parsed);
                }}
                style={[
                  styles.numInput,
                  compact && styles.numInputCompact,
                  {
                    color: colors.textPrimary,
                    fontFamily: theme.typography.mono.fontFamily,
                  },
                ]}
              />

              <TouchableOpacity
                disabled={!canInc}
                onPress={() => clampAndCommit(field, field.value + step)}
                activeOpacity={0.7}
                style={[
                  styles.stepBtn,
                  compact && styles.stepBtnCompact,
                  { backgroundColor: colors.surfaceElevated, opacity: canInc ? 1 : 0.35 },
                ]}
              >
                <Text style={[styles.stepText, { color: colors.textPrimary }]}>+</Text>
              </TouchableOpacity>
            </View>
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 10,
    flexWrap: 'wrap',
  },
  rowCompact: {
    gap: 8,
  },
  unitBox: {
    flex: 1,
    minWidth: 102,
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  unitBoxCompact: {
    minWidth: 92,
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 14,
  },
  unitLabel: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  controlRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    gap: 4,
  },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnCompact: {
    width: 26,
    height: 26,
    borderRadius: 13,
  },
  stepText: {
    fontSize: 18,
    fontWeight: '600',
    lineHeight: 20,
  },
  numInput: {
    flex: 1,
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '700',
    paddingVertical: 2,
    minWidth: 34,
  },
  numInputCompact: {
    fontSize: 16,
    minWidth: 28,
  },
});
