import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { useTheme } from '../ThemeContext';
import { fonts, palette, PRESS_OPACITY } from '../theme';

// A segmented control in the iOS style: grey track, the chosen segment raised
// on a white pill.
export default function SegmentedControl<T extends string>({ options, value, onChange }: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
}) {
  const { theme } = useTheme();
  const stage = theme.key === 'stage';
  return (
    <View accessibilityRole="tablist" style={[styles.track, { backgroundColor: stage ? theme.surfaceAlt : palette.slate200 }]}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <TouchableOpacity activeOpacity={PRESS_OPACITY}
            key={o.value}
            onPress={() => onChange(o.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={[styles.seg, on && [styles.on, { backgroundColor: stage ? theme.surface : palette.white }]]}
          >
            <Text numberOfLines={1} style={{ fontFamily: on ? fonts.semibold : fonts.medium, fontSize: 14, color: theme.text }} maxFontSizeMultiplier={1.3}>{o.label}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', borderRadius: 10, padding: 3 },
  seg: { flex: 1, minHeight: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  on: { shadowColor: '#000', shadowOpacity: 0.08, shadowRadius: 3, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
});
