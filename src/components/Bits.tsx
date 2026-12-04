import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Image, Platform, TextInput } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Icon from './Icon';
import type { IconName } from './icons';
import { useTheme } from '../ThemeContext';
import {
  fonts,
  brandGradient,
  brandGradientLocations,
  gradientStart,
  gradientEnd,
  diagonalStart,
  diagonalEnd,
  palette,
  PRESS_OPACITY,
} from '../theme';

// The approved horizontal logo (design spec v5), the same files the website
// serves from /brand. `height` sets the lockup's size; the width follows.
const LOGO_RATIO = 800 / 228;
export function Logo({ height = 40 }: { height?: number }) {
  const { theme } = useTheme();
  return (
    <Image
      source={theme.key === 'stage' ? require('../../assets/brand/reherza-logo-on-dark.png') : require('../../assets/brand/reherza-logo-on-light.png')}
      style={{ height, width: height * LOGO_RATIO }}
      resizeMode="contain"
      accessibilityRole="image"
      accessibilityLabel="Reherza"
    />
  );
}

// Initials avatar on the brand's 135° blue→cyan sweep — a "small decorative
// highlight" in the palette guide's terms.
export function Avatar({ initials, size = 40 }: { initials: string; size?: number }) {
  return (
    <LinearGradient
      colors={brandGradient}
      locations={brandGradientLocations}
      start={diagonalStart}
      end={diagonalEnd}
      style={{ width: size, height: size, borderRadius: size, alignItems: 'center', justifyContent: 'center' }}
    >
      <Text style={{ color: palette.white, fontFamily: fonts.bold, fontSize: size * 0.38 }}>{initials}</Text>
    </LinearGradient>
  );
}

// Back control on stack screens, drawn the way each platform's own bar draws
// it: "‹ Back" in the accent on iOS, a bare arrow on Android.
export function BackButton({ onPress, label = 'Back' }: { onPress: () => void; label?: string }) {
  const { theme } = useTheme();
  const ios = Platform.OS === 'ios';
  return (
    <TouchableOpacity activeOpacity={PRESS_OPACITY}
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={ios ? label : 'Go back'}
      style={styles.back}
    >
      <Icon name="back" size={ios ? 20 : 24} color={ios ? theme.accent : theme.text} />
      {ios ? <Text style={{ fontFamily: fonts.regular, fontSize: 17, color: theme.accent }} maxFontSizeMultiplier={1.3}>{label}</Text> : null}
    </TouchableOpacity>
  );
}

// The navigation bar on stack screens: back on the left, the title centred
// (iOS) or beside the arrow (Android), and an optional action on the right.
export function NavBar({ title, onBack, backLabel, right }: { title?: string; onBack: () => void; backLabel?: string; right?: React.ReactNode }) {
  const { theme } = useTheme();
  const ios = Platform.OS === 'ios';
  return (
    <View style={styles.nav}>
      <View style={styles.navSide}><BackButton onPress={onBack} label={backLabel} /></View>
      {title ? (
        <Text numberOfLines={1} style={[styles.navTitle, { color: theme.text, textAlign: ios ? 'center' : 'left' }]} maxFontSizeMultiplier={1.3}>{title}</Text>
      ) : <View style={{ flex: 1 }} />}
      <View style={[styles.navSide, { alignItems: 'flex-end' }]}>{right}</View>
    </View>
  );
}

// The "…" control that opens a screen's or a row's menu (see lib/menu).
export function MoreButton({ onPress, label = 'More actions' }: { onPress: () => void; label?: string }) {
  const { theme } = useTheme();
  return (
    <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={onPress} hitSlop={6} accessibilityRole="button" accessibilityLabel={label} style={styles.icon44}>
      <Icon name="more" size={20} color={theme.accent} />
    </TouchableOpacity>
  );
}

// The grey search field (design spec v5: History, Library).
export function SearchField({ value, onChangeText, placeholder, autoFocus }: { value: string; onChangeText: (v: string) => void; placeholder: string; autoFocus?: boolean }) {
  const { theme } = useTheme();
  return (
    <View style={[styles.search, { backgroundColor: theme.key === 'stage' ? theme.surfaceAlt : palette.slate200 }]}>
      <Icon name="search" size={17} color={theme.muted} />
      <TextInput
        autoFocus={autoFocus}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={theme.muted}
        returnKeyType="search"
        clearButtonMode="while-editing"
        autoCorrect={false}
        accessibilityLabel={placeholder}
        style={{ flex: 1, minHeight: 40, fontFamily: fonts.regular, fontSize: 17, color: theme.text }}
      />
    </View>
  );
}

// A text action in a screen header ("Cancel", "Edit lines", "End"). The label
// is small, so the tap target is padded out to the platform floor.
export function HeaderAction({
  label,
  onPress,
  icon,
  color,
  disabled,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  color?: string;
  disabled?: boolean;
}) {
  const { theme } = useTheme();
  const fg = color || theme.accent;
  return (
    <TouchableOpacity activeOpacity={PRESS_OPACITY}
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[styles.headerAction, disabled && { opacity: 0.4 }]}
    >
      {icon ? <Icon name={icon} size={15} color={fg} /> : null}
      <Text style={{ fontFamily: fonts.bold, fontSize: 13.5, color: fg }} maxFontSizeMultiplier={1.3}>{label}</Text>
    </TouchableOpacity>
  );
}

// Progress bar with the brand sweep as its fill — one of the few surfaces the
// palette guide reserves the gradient for.
export function ProgressBar({
  progress = 0.5,
  height = 9,
  track,
}: {
  progress?: number;
  height?: number;
  track?: string;
}) {
  const { theme } = useTheme();
  const clamped = Math.min(1, Math.max(0, progress));
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: track || theme.surfaceAlt, overflow: 'hidden' }}>
      <LinearGradient
        colors={brandGradient}
        locations={brandGradientLocations}
        start={gradientStart}
        end={gradientEnd}
        style={{ width: `${clamped * 100}%`, height: '100%', borderRadius: height / 2 }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 44, minWidth: 44, paddingHorizontal: 4 },
  nav: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 8 },
  navSide: { minWidth: 88, flexShrink: 0 },
  navTitle: { flex: 1, fontFamily: fonts.semibold, fontSize: 17 },
  icon44: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, paddingHorizontal: 10 },
  headerAction: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 4, justifyContent: 'center' },
});
