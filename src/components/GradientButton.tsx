import React from 'react';
import { Text, StyleSheet, TouchableOpacity, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Icon from './Icon';
import type { IconName } from './icons';
import { useTheme } from '../ThemeContext';
import {
  brandGradient,
  brandGradientLocations,
  gradientStart,
  gradientEnd,
  fonts,
  radii,
  palette,
  PRESS_OPACITY,
  buttonSpacing,
} from '../theme';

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

// The primary action: the brand gradient (#2367EA → #07B3D5), 52 pt tall with
// 10 pt corners and no shadow (design spec v5). Disabled is a plain grey
// button, not a faded gradient, so it never reads as tappable.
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
  const body = (
    <>
      {icon ? <Icon name={icon} size={18} color={disabled ? theme.muted : palette.white} /> : null}
      <Text
        style={[styles.label, small && styles.labelSmall, disabled && { color: theme.muted }, textStyle]}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        maxFontSizeMultiplier={1.3}
      >
        {label}
      </Text>
    </>
  );
  const box = [styles.box, { minHeight: small ? buttonSpacing.minHeight : buttonSpacing.height }];
  return (
    <TouchableOpacity activeOpacity={PRESS_OPACITY}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={[styles.wrap, style]}
    >
      {disabled ? (
        <View style={[box, { backgroundColor: theme.key === 'stage' ? theme.surfaceAlt : palette.slate200 }]}>{body}</View>
      ) : (
        <LinearGradient colors={brandGradient} locations={brandGradientLocations} start={gradientStart} end={gradientEnd} style={box}>
          {body}
        </LinearGradient>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  wrap: { borderRadius: radii.button },
  box: {
    borderRadius: radii.button,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: buttonSpacing.padX,
  },
  label: { color: palette.white, fontFamily: fonts.semibold, fontSize: 17 },
  labelSmall: { fontSize: 15 },
});
