import React from 'react';
import { Text, StyleSheet, TouchableOpacity, type StyleProp, type ViewStyle } from 'react-native';
import Icon from './Icon';
import type { IconName } from './icons';
import { useTheme } from '../ThemeContext';
import { fonts, radii, PRESS_OPACITY, buttonSpacing } from '../theme';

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

// The secondary action: a tinted button (Highlight Blue fill, accent label),
// the platform's "bordered" style in design spec v5. Same 52 pt / 10 pt shape
// as the primary so a pair of them lines up.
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
  const color = danger ? theme.destructive : secondary ? theme.accent2 : theme.accent;
  const backgroundColor = danger ? theme.destructiveBg : theme.accentSurface;

  return (
    <TouchableOpacity activeOpacity={PRESS_OPACITY}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.btn, { backgroundColor, minHeight: small ? buttonSpacing.minHeight : buttonSpacing.height }, flex && { flex: 1 }, style]}
    >
      {icon ? <Icon name={icon} size={small ? 16 : 18} color={color} /> : null}
      <Text style={[styles.label, { color, fontSize: small ? 15 : 17 }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85} maxFontSizeMultiplier={1.3}>{label}</Text>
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
  },
  label: { fontFamily: fonts.semibold },
});
