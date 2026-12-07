import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Pressable, Image, Platform, TextInput, type StyleProp, type ViewStyle } from 'react-native';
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
  material,
  md,
  mdShape,
  typo,
} from '../theme';
import { sentenceCase } from '../lib/format';

// Android's press feedback: the platform ripple, clipped to the control.
export const RIPPLE = { color: 'rgba(10,16,32,0.10)' } as const;
export const RIPPLE_BORDERLESS = { color: 'rgba(10,16,32,0.10)', borderless: true, radius: 24 } as const;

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
  const { theme } = useTheme();
  // Android: a tonal circle (primaryContainer) with the initials in primary.
  if (material) {
    return (
      <View style={{ width: size, height: size, borderRadius: size, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.accentSurface }}>
        <Text style={{ color: theme.accent, ...fonts.medium, fontSize: size * 0.4 }}>{initials}</Text>
      </View>
    );
  }
  return (
    <LinearGradient
      colors={brandGradient}
      locations={brandGradientLocations}
      start={diagonalStart}
      end={diagonalEnd}
      style={{ width: size, height: size, borderRadius: size, alignItems: 'center', justifyContent: 'center' }}
    >
      <Text style={{ color: palette.white, ...fonts.bold, fontSize: size * 0.38 }}>{initials}</Text>
    </LinearGradient>
  );
}

// Back control on stack screens, drawn the way each platform's own bar draws
// it: "‹ Back" in the accent on iOS, a bare arrow on Android.
export function BackButton({ onPress, label = 'Back' }: { onPress: () => void; label?: string }) {
  const { theme } = useTheme();
  const ios = Platform.OS === 'ios';
  // Android: the TopAppBar's Up arrow, a 24dp glyph in a 48dp target.
  if (material) {
    return (
      <Pressable onPress={onPress} android_ripple={RIPPLE_BORDERLESS} accessibilityRole="button" accessibilityLabel="Navigate up" style={styles.icon48}>
        <Icon name="back" size={24} color={theme.text} />
      </Pressable>
    );
  }
  return (
    <TouchableOpacity activeOpacity={PRESS_OPACITY}
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={ios ? label : 'Go back'}
      style={styles.back}
    >
      <Icon name="back" size={ios ? 20 : 24} color={ios ? theme.accent : theme.text} />
      {ios ? <Text style={{ ...fonts.regular, fontSize: 17, color: theme.accent }} maxFontSizeMultiplier={1.3}>{label}</Text> : null}
    </TouchableOpacity>
  );
}

// The navigation bar on stack screens: back on the left, the title centred
// (iOS) or beside the arrow (Android), and an optional action on the right.
export function NavBar({ title, onBack, backLabel, right }: { title?: string; onBack: () => void; backLabel?: string; right?: React.ReactNode }) {
  const { theme } = useTheme();
  const ios = Platform.OS === 'ios';
  // Android: Material's small TopAppBar, 64dp, the Up arrow then the title
  // (titleLarge) on the left, actions on the right.
  if (material) {
    return (
      <View style={styles.appBar}>
        <BackButton onPress={onBack} />
        <Text numberOfLines={1} style={[md.appBar, { flex: 1, marginLeft: 4, color: theme.text }]} accessibilityRole="header">{title ? sentenceCase(title) : ''}</Text>
        {right}
      </View>
    );
  }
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
export function MoreButton({ onPress, label = 'More actions', color }: { onPress: () => void; label?: string; color?: string }) {
  const { theme } = useTheme();
  if (material) {
    return (
      <Pressable onPress={onPress} android_ripple={RIPPLE_BORDERLESS} accessibilityRole="button" accessibilityLabel={label} style={styles.icon48}>
        <Icon name="more" size={24} color={theme.text} />
      </Pressable>
    );
  }
  return (
    <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={onPress} hitSlop={6} accessibilityRole="button" accessibilityLabel={label} style={styles.icon44}>
      <Icon name="more" size={20} color={color ?? theme.accent} />
    </TouchableOpacity>
  );
}

// The grey search field (design spec v5: History, Library).
export function SearchField({ value, onChangeText, placeholder, autoFocus }: { value: string; onChangeText: (v: string) => void; placeholder: string; autoFocus?: boolean }) {
  const { theme } = useTheme();
  // Android: Material's SearchBar, a full-width stadium on surfaceContainer.
  if (material) {
    return (
      <View style={[styles.mdSearch, { backgroundColor: theme.surfaceAlt }]}>
        <Icon name="search" size={24} color={theme.muted} />
        <TextInput
          autoFocus={autoFocus}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.muted}
          returnKeyType="search"
          autoCorrect={false}
          accessibilityLabel={placeholder}
          style={[md.bodyLarge, { flex: 1, color: theme.text, paddingVertical: 0 }]}
        />
        {value ? (
          <Pressable onPress={() => onChangeText('')} android_ripple={RIPPLE_BORDERLESS} accessibilityRole="button" accessibilityLabel="Clear search" style={styles.icon48}>
            <Icon name="close" size={20} color={theme.muted} />
          </Pressable>
        ) : null}
      </View>
    );
  }
  return (
    <View style={[styles.search, { backgroundColor: theme.surfaceAlt }]}>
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
        style={{ flex: 1, minHeight: 40, ...fonts.regular, fontSize: 17, color: theme.text }}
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
  // Android: a Material text button.
  if (material) {
    return (
      <Pressable onPress={onPress} disabled={disabled} android_ripple={RIPPLE} accessibilityRole="button" accessibilityLabel={label}
        style={[styles.mdTextButton, disabled && { opacity: 0.38 }]}>
        {icon ? <Icon name={icon} size={18} color={fg} /> : null}
        <Text style={[md.label, { fontSize: 15, color: fg }]}>{sentenceCase(label)}</Text>
      </Pressable>
    );
  }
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
      <Text style={{ ...fonts.regular, fontSize: 17, color: fg }} maxFontSizeMultiplier={1.3}>{label}</Text>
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
  // Android: Material's linear indicator, a solid primary bar with a rounded
  // end (no gradient), on the design's invisible track unless one is asked for.
  if (material) {
    const h = Math.min(height, 6);
    return (
      <View style={{ height: h, borderRadius: h / 2, backgroundColor: track ?? 'transparent', overflow: 'hidden' }}>
        <View style={{ width: `${clamped * 100}%`, height: '100%', borderRadius: h / 2, backgroundColor: theme.accent }} />
      </View>
    );
  }
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: track || theme.divider, overflow: 'hidden' }}>
      <View style={{ width: `${clamped * 100}%`, height: '100%', borderRadius: height / 2, backgroundColor: theme.accent }} />
    </View>
  );
}

// ── Android-only building blocks (Material 3, design review draft v2) ─────

/** A filter chip: 32dp, small corners; selected is tonal (primaryContainer)
 *  with a primary label, unselected is outlined. 48dp touch target. */
export function Chip({ label, selected, onPress, accessibilityLabel, check, menu }: { label: string; selected?: boolean; onPress: () => void; accessibilityLabel?: string; check?: boolean; menu?: boolean }) {
  const { theme } = useTheme();
  // iOS (v7): pills that share their row, navy when selected (a checkmark
  // too where several can be chosen), the neutral surface when not.
  if (!material) {
    return (
      <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={onPress} hitSlop={{ top: 2, bottom: 2 }}
        accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ selected: Boolean(selected) }}
        style={[styles.iosChip, { backgroundColor: selected ? theme.text : theme.surfaceAlt }]}>
        {check && selected ? <Icon name="check" size={14} color={theme.bg} /> : null}
        <Text numberOfLines={1} style={[selected ? fonts.semibold : fonts.regular, { fontSize: 15, color: selected ? theme.bg : theme.text }]}>{label}</Text>
        {menu ? <Icon name="down" size={12} color={selected ? theme.bg : theme.text} /> : null}
      </TouchableOpacity>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      android_ripple={RIPPLE}
      hitSlop={{ top: 8, bottom: 8 }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected: Boolean(selected) }}
      style={[styles.chip, selected ? { backgroundColor: theme.accentSurface, borderColor: theme.accentSurface } : { borderColor: theme.border }]}
    >
      <Text numberOfLines={1} style={[md.label, { color: selected ? theme.accent : theme.text }]}>{label}</Text>
    </Pressable>
  );
}

/** A row of chips, left-aligned and wrapping. */
export function ChipRow({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, style]}>{children}</View>;
}

/** Material ListItem on the page, divided by a full-width rule below:
 *  headline (16 medium), supporting text (14), an optional third line, and a
 *  trailing control. The whole row is the tap target. */
export function ListRow({
  title,
  subtitle,
  extra,
  trailing,
  onPress,
  onLongPress,
  titleColor,
  titleBold,
  value,
  divider = true,
  accessibilityLabel,
  leading,
}: {
  title: string;
  /** iOS: an icon or icon tile before the text; the divider starts after it. */
  leading?: React.ReactNode;
  subtitle?: React.ReactNode;
  extra?: React.ReactNode;
  trailing?: 'chevron' | 'play' | React.ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  titleColor?: string;
  titleBold?: boolean;
  /** A setting's current value, shown before the chevron. */
  value?: string;
  divider?: boolean;
  accessibilityLabel?: string;
}) {
  const { theme } = useTheme();
  if (!material) {
    const mark = trailing === 'chevron' ? <Icon name="forward" size={14} color={theme.muted} />
      : trailing === 'play' ? <Icon name="play" size={24} color={theme.accent} />
      : trailing;
    const content = (
      <>
        {leading}
        <View style={[styles.iosRowMain, divider && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.divider }]}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[typo.rowTitle, { color: titleColor ?? theme.text }, titleBold && fonts.bold]}>{title}</Text>
            {subtitle ? (typeof subtitle === 'string' ? <Text style={[typo.small, { color: theme.muted }]}>{subtitle}</Text> : subtitle) : null}
            {extra}
          </View>
          {value ? <Text numberOfLines={1} style={[typo.body, { color: theme.muted }]}>{value}</Text> : null}
          {mark ? <View style={{ minWidth: 20, alignItems: 'flex-end' }}>{mark}</View> : null}
        </View>
      </>
    );
    return onPress || onLongPress ? (
      <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={onPress} onLongPress={onLongPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title} style={styles.iosRow}>
        {content}
      </TouchableOpacity>
    ) : (
      <View style={styles.iosRow}>{content}</View>
    );
  }
  const glyph = trailing === 'chevron' ? <Icon name="forward" size={24} color={theme.muted} />
    : trailing === 'play' ? <Icon name="play" size={28} color={theme.accent} />
    : trailing;
  const body = (
    <>
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={2} style={[md.rowTitle, { color: titleColor ?? theme.text }, titleBold && { ...fonts.bold }]}>{title}</Text>
        {subtitle ? (typeof subtitle === 'string' ? <Text numberOfLines={2} style={[md.body, { color: theme.muted }]}>{subtitle}</Text> : subtitle) : null}
        {extra}
      </View>
      {value ? <Text numberOfLines={1} style={[md.bodyLarge, { color: theme.text }]}>{value}</Text> : null}
      {glyph ? <View style={{ minWidth: 24, alignItems: 'center' }}>{glyph}</View> : null}
    </>
  );
  const rowStyle = [styles.listRow, divider && { borderBottomWidth: 1, borderBottomColor: theme.divider }];
  return onPress || onLongPress ? (
    <Pressable onPress={onPress} onLongPress={onLongPress} android_ripple={RIPPLE} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title} style={rowStyle}>
      {body}
    </Pressable>
  ) : (
    <View style={rowStyle}>{body}</View>
  );
}

/** iOS (v7): a glyph on a 40 pt rounded square, leading a list row: neutral
 *  with a navy glyph, or Highlight Blue with a blue one (`tint`). */
export function IconTile({ icon = 'doc', tint }: { icon?: IconName; tint?: boolean }) {
  const { theme } = useTheme();
  return (
    <View style={{ width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: tint ? theme.accentSurface : theme.surfaceAlt }}>
      <Icon name={icon} size={20} color={tint ? theme.accent : theme.text} />
    </View>
  );
}

/** A shortcut tile on the neutral surface, icon over label: a blue glyph
 *  (`tint`) or a navy one. */
export function Tile({ icon, label, onPress, tint }: { icon: IconName; label: string; onPress: () => void; tint?: boolean }) {
  const { theme } = useTheme();
  return (
    <Pressable onPress={onPress} android_ripple={RIPPLE} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [styles.tile, { backgroundColor: theme.surfaceAlt }, !material && pressed && { opacity: PRESS_OPACITY }]}>
      <Icon name={icon} size={24} color={tint ? theme.accent : theme.text} />
      <Text numberOfLines={1} style={[typo.rowTitle, { color: theme.text }]}>{label}</Text>
    </Pressable>
  );
}

/** A section heading on an Android page ("Recent scripts", "Your roles"). */
export function SectionTitle({ title, right, style }: { title: string; right?: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const { theme } = useTheme();
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: material ? 48 : 44 }, style]}>
      <Text style={[typo.section, { color: theme.text, flexShrink: 1 }]} accessibilityRole="header">{title}</Text>
      {right}
    </View>
  );
}

/** A 48dp icon button (Material standard icon button). */
export function IconButton({ icon, onPress, label, color, size }: { icon: IconName; onPress: () => void; label: string; color?: string; size?: number }) {
  const { theme } = useTheme();
  if (!material) {
    return (
      <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={styles.icon44}>
        <Icon name={icon} size={size ?? 22} color={color ?? theme.text} />
      </TouchableOpacity>
    );
  }
  size = size ?? 24;
  return (
    <Pressable onPress={onPress} android_ripple={RIPPLE_BORDERLESS} accessibilityRole="button" accessibilityLabel={label} style={styles.icon48}>
      <Icon name={icon} size={size} color={color ?? theme.text} />
    </Pressable>
  );
}

/** A centred or left-aligned Material text button in the primary colour. */
export function TextButton({ label, onPress, align = 'center', color }: { label: string; onPress: () => void; align?: 'center' | 'left' | 'right'; color?: string }) {
  const { theme } = useTheme();
  if (!material) {
    return (
      <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
        style={{ minHeight: 44, justifyContent: 'center', alignSelf: align === 'center' ? 'center' : align === 'left' ? 'flex-start' : 'flex-end' }}>
        <Text style={[typo.bodyLarge, { color: color ?? theme.accent }]}>{label}</Text>
      </TouchableOpacity>
    );
  }
  return (
    <Pressable onPress={onPress} android_ripple={RIPPLE} accessibilityRole="button" accessibilityLabel={label}
      style={[styles.mdTextButton, { alignSelf: align === 'center' ? 'center' : align === 'left' ? 'flex-start' : 'flex-end', paddingHorizontal: align === 'center' ? 12 : 0 }]}>
      <Text style={[md.label, { fontSize: 15, color: color ?? theme.accent }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: { flex: 1, minHeight: 88, borderRadius: mdShape.card, padding: 16, justifyContent: 'space-between', gap: 12, overflow: 'hidden' },
  appBar: { flexDirection: 'row', alignItems: 'center', height: mdShape.appBar, paddingHorizontal: 8 },
  icon48: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 24 },
  mdSearch: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, borderRadius: mdShape.stadium, paddingLeft: 16, paddingRight: 4 },
  mdTextButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48, paddingHorizontal: 12, borderRadius: mdShape.stadium, overflow: 'hidden' },
  chip: { minHeight: 32, paddingHorizontal: 16, borderRadius: mdShape.chip, borderWidth: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  iosChip: { flexGrow: 1, flexDirection: 'row', gap: 6, minHeight: 40, paddingHorizontal: 18, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  iosRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iosRowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingVertical: 12 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 56, paddingHorizontal: 8, paddingTop: 16, paddingBottom: 20 },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 44, minWidth: 44, paddingHorizontal: 4 },
  nav: { flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingHorizontal: 8 },
  navSide: { minWidth: 88, flexShrink: 0 },
  navTitle: { flex: 1, ...fonts.semibold, fontSize: 17 },
  icon44: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, borderRadius: 999, paddingHorizontal: 14 },
  headerAction: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 4, justifyContent: 'center' },
});
