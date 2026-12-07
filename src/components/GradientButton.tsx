import React from 'react';
import { Text, StyleSheet, TouchableOpacity, Pressable, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Icon from './Icon';
import type { IconName } from './icons';
import { useTheme } from '../ThemeContext';
import {
  fonts,
  radii,
  palette,
  PRESS_OPACITY,
  buttonSpacing,
  material,
  md,
  mdShape,
} from '../theme';
import { sentenceCase } from '../lib/format';

interface GradientButtonProps {
  label: string;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  /** Leading glyph, e.g. `plus` on New Script. */
  icon?: IconName;
  small?: boolean;
  disabled?: boolean;
}

// The primary action. iOS (design review v7): deep navy (Primary Dark), 52 pt
// tall with 13 pt corners and no shadow; on the dark theme it inverts. The
// label wraps and the button grows rather than shrinking the text. Disabled is
// a plain grey button, so it never reads as tappable.
export default function GradientButton({
  label,
  onPress,
  style,
  textStyle,
  icon,
  small,
  disabled,
}: GradientButtonProps) {
  const { theme } = useTheme();
  // Android (Material 3 review): a filled stadium in Primary Dark with a light
  // label; the gradient stays a brand accent, never an action. Disabled is
  // surfaceContainer with a muted label. Text scales, never shrinks to fit.
  if (material) {
    const fg = disabled ? theme.muted : theme.bg;
    return (
      <Pressable
        onPress={onPress}
        disabled={disabled}
        android_ripple={{ color: 'rgba(255,255,255,0.20)' }}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: Boolean(disabled) }}
        style={[styles.md, { minHeight: small ? mdShape.buttonSmall : mdShape.buttonHeight, backgroundColor: disabled ? theme.surfaceAlt : theme.text }, style]}
      >
        {icon ? <Icon name={icon} size={18} color={fg} /> : null}
        <Text style={[styles.mdLabel, { color: fg }, textStyle]}>{sentenceCase(label)}</Text>
      </Pressable>
    );
  }
  const fg = disabled ? theme.muted : theme.bg;
  return (
    <TouchableOpacity activeOpacity={PRESS_OPACITY}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={[styles.box, { minHeight: small ? buttonSpacing.minHeight : buttonSpacing.height, backgroundColor: disabled ? (theme.key === 'stage' ? theme.surfaceAlt : palette.slate200) : theme.text }, style]}
    >
      {icon ? <Icon name={icon} size={18} color={fg} /> : null}
      <Text style={[styles.label, small && styles.labelSmall, { color: fg }, textStyle]}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: radii.button,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: buttonSpacing.padX,
    paddingVertical: 8,
  },
  label: { ...fonts.semibold, fontSize: 17, textAlign: 'center' },
  labelSmall: { fontSize: 15 },
  md: { borderRadius: mdShape.stadium, overflow: 'hidden', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 24 },
  mdLabel: { ...md.label, fontSize: 15 },
});
