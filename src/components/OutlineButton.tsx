import React from 'react';
import { Text, StyleSheet, TouchableOpacity, Pressable, type StyleProp, type ViewStyle } from 'react-native';
import Icon from './Icon';
import type { IconName } from './icons';
import { useTheme } from '../ThemeContext';
import { fonts, radii, PRESS_OPACITY, buttonSpacing, material, md, mdShape } from '../theme';
import { sentenceCase } from '../lib/format';

interface OutlineButtonProps {
  label: string;
  /** Leading glyph, e.g. `video` on Record Self-Tape. */
  icon?: IconName;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  /** Renders the destructive step (#DC2626) — sign out, delete, cancel. */
  danger?: boolean;
  /** Cyan-lettered variant for the second choice beside a CTA. */
  secondary?: boolean;
  small?: boolean;
  flex?: boolean;
}

// The secondary action. iOS (design review v7): the neutral surface with a
// navy label (red for danger), the same 52 pt / 13 pt shape as the primary so
// a pair of them lines up. The label wraps rather than shrinking.
export default function OutlineButton({
  label,
  icon,
  onPress,
  style,
  danger,
  secondary,
  small,
  flex,
}: OutlineButtonProps) {
  const { theme } = useTheme();
  // Android: Material's outlined button, a 1dp Border Grey stadium with an
  // onSurface label (the destructive colour for danger).
  if (material) {
    const fg = danger ? theme.destructive : theme.text;
    return (
      <Pressable
        onPress={onPress}
        android_ripple={{ color: 'rgba(10,16,32,0.10)' }}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={[styles.md, { borderColor: theme.border, minHeight: small ? mdShape.buttonSmall : mdShape.buttonHeight }, flex && { flex: 1 }, style]}
      >
        {icon ? <Icon name={icon} size={18} color={fg} /> : null}
        <Text style={[md.label, { fontSize: 15, color: fg }]}>{sentenceCase(label)}</Text>
      </Pressable>
    );
  }
  const color = danger ? theme.destructive : theme.text;
  const backgroundColor = theme.surfaceAlt;

  return (
    <TouchableOpacity activeOpacity={PRESS_OPACITY}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.btn, { backgroundColor, minHeight: small ? buttonSpacing.minHeight : buttonSpacing.height }, flex && { flex: 1 }, style]}
    >
      {icon ? <Icon name={icon} size={small ? 16 : 18} color={color} /> : null}
      <Text style={[styles.label, { color, fontSize: small ? 15 : 17 }]}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  btn: {
    borderRadius: radii.button,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: buttonSpacing.padX,
    paddingVertical: 8,
  },
  label: { ...fonts.semibold, textAlign: 'center' },
  md: { borderRadius: mdShape.stadium, borderWidth: 1, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 24 },
});
