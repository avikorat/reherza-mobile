import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  TouchableOpacity,
  type KeyboardTypeOptions,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import Icon from './Icon';
import { useTheme } from '../ThemeContext';
import { fonts, radii, buttonSpacing, PRESS_OPACITY, material, md, mdShape } from '../theme';

interface FieldProps {
  label?: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  secure?: boolean;
  showToggle?: boolean;
  focused?: boolean;
  keyboardType?: KeyboardTypeOptions;
  /** What the OS may fill in: 'email', 'username', 'password', 'new-password',
   *  'name-given', 'name-family', 'tel'… Defaults from `secure` / `keyboardType`. */
  autoComplete?: TextInputProps['autoComplete'];
  autoCapitalize?: TextInputProps['autoCapitalize'];
  returnKeyType?: TextInputProps['returnKeyType'];
  onSubmitEditing?: () => void;
  style?: StyleProp<ViewStyle>;
  /** Android: what's behind the field, so the notched label sits on it.
   *  Defaults to the page. */
  labelBg?: string;
  multiline?: boolean;
  onSelectionChange?: TextInputProps['onSelectionChange'];
}

// A labelled 52 pt input. iOS (design review v7): label above, a borderless
// field filled with the neutral surface (white when it sits on a neutral card,
// see `labelBg`), eye toggle for passwords. AutoFill works through
// `autoComplete` on both platforms.
export default function Field({
  label,
  value,
  onChangeText,
  placeholder,
  secure,
  showToggle,
  focused: focusedProp,
  keyboardType,
  autoComplete,
  autoCapitalize = 'none',
  returnKeyType,
  onSubmitEditing,
  style,
  labelBg,
  multiline,
  onSelectionChange,
}: FieldProps) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  const [hide, setHide] = useState(Boolean(secure));
  const active = focusedProp ?? focused;

  // Android: Material's outlined text field, 56dp with 4dp corners and the
  // label notched into the top edge. Focus draws the 2dp primary outline as an
  // overlay, so only colours change (see the note on the iOS field below).
  if (material) {
    return (
      <View style={[{ paddingTop: label ? 8 : 0 }, style]}>
        <View style={[styles.mdField, { borderColor: theme.border, minHeight: multiline ? 96 : mdShape.fieldHeight }]}>
          <TextInput
            value={value}
            onChangeText={onChangeText}
            placeholder={placeholder}
            placeholderTextColor={theme.muted}
            secureTextEntry={hide}
            keyboardType={keyboardType}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={[md.bodyLarge, styles.mdInput, { color: theme.text }, multiline && { alignSelf: 'stretch', textAlignVertical: 'top', paddingTop: 16 }]}
            autoCapitalize={autoCapitalize}
            autoCorrect={false}
            autoComplete={autoComplete ?? (secure ? 'password' : keyboardType === 'email-address' ? 'email' : undefined)}
            importantForAutofill="yes"
            returnKeyType={returnKeyType}
            onSubmitEditing={onSubmitEditing}
            multiline={multiline}
            onSelectionChange={onSelectionChange}
            accessibilityLabel={label || placeholder}
          />
          {showToggle ? (
            <TouchableOpacity activeOpacity={PRESS_OPACITY}
              onPress={() => setHide((h) => !h)}
              accessibilityRole="button"
              accessibilityLabel={hide ? 'Show password' : 'Hide password'}
              style={styles.mdToggle}
            >
              <Icon name={hide ? 'eye' : 'eyeOff'} size={24} color={theme.muted} />
            </TouchableOpacity>
          ) : null}
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.mdFocus, { borderColor: active ? theme.accent : 'transparent' }]} />
        </View>
        {label ? (
          <Text pointerEvents="none" style={[styles.mdLabel, { color: active ? theme.accent : theme.muted, backgroundColor: labelBg ?? theme.bg }]}>
            {/* Material labels are sentence case: "NAME" reads "Name". */}
            {/^[A-Z\s&]+$/.test(label) ? label[0] + label.slice(1).toLowerCase() : label}
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <View style={style}>
      {label ? <Text style={[styles.label, { color: theme.text }]} maxFontSizeMultiplier={1.4}>{label}</Text> : null}
      <View
        style={[
          styles.field,
          // Only the colour changes on focus. Toggling elevation / shadow (or
          // anything that re-lays-out the wrapper) on focus makes the new
          // architecture blur the input immediately and hop to the next field
          // (facebook/react-native#45798).
          { backgroundColor: labelBg && labelBg !== theme.bg ? theme.surface : theme.surfaceAlt, borderColor: active ? theme.accent : 'transparent' },
        ]}
      >
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.muted}
          secureTextEntry={hide}
          keyboardType={keyboardType}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[styles.input, { color: theme.text }, multiline && { minHeight: 52, textAlignVertical: 'top' }]}
          multiline={multiline}
          onSelectionChange={onSelectionChange}
          autoCapitalize={autoCapitalize}
          autoCorrect={false}
          autoComplete={autoComplete ?? (secure ? 'password' : keyboardType === 'email-address' ? 'email' : undefined)}
          returnKeyType={returnKeyType}
          onSubmitEditing={onSubmitEditing}
          accessibilityLabel={label || placeholder}
        />
        {showToggle ? (
          <TouchableOpacity activeOpacity={PRESS_OPACITY}
            onPress={() => setHide((h) => !h)}
            accessibilityRole="button"
            accessibilityLabel={hide ? 'Show password' : 'Hide password'}
            style={styles.toggle}
          >
            <Icon name={hide ? 'eye' : 'eyeOff'} size={20} color={theme.muted} />
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { ...fonts.semibold, fontSize: 13, lineHeight: 18, marginBottom: 6 },
  field: {
    borderRadius: radii.button,
    borderWidth: 1,
    minHeight: buttonSpacing.height,
    paddingLeft: 14,
    flexDirection: 'row',
    alignItems: 'center',
  },
  input: { flex: 1, ...fonts.regular, fontSize: 17, paddingTop: 13, paddingBottom: 13, paddingRight: 14 },
  toggle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  mdField: { borderWidth: 1, borderRadius: mdShape.field, flexDirection: 'row', alignItems: 'center' },
  mdInput: { flex: 1, paddingHorizontal: 16, paddingVertical: 14 },
  mdToggle: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  mdFocus: { borderWidth: 2, borderRadius: mdShape.field },
  mdLabel: { position: 'absolute', top: 0, left: 12, paddingHorizontal: 4, ...fonts.medium, fontSize: 12, lineHeight: 16 },
});
