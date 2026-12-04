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
import { fonts, radii, buttonSpacing, PRESS_OPACITY } from '../theme';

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
}

// A labelled 52 pt input (design spec v5): label above, white field, eye toggle
// for passwords. AutoFill works through `autoComplete` on both platforms.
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
}: FieldProps) {
  const { theme } = useTheme();
  const [focused, setFocused] = useState(false);
  const [hide, setHide] = useState(Boolean(secure));
  const active = focusedProp ?? focused;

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
          { backgroundColor: theme.surface, borderColor: active ? theme.accent : theme.border },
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
          style={[styles.input, { color: theme.text }]}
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
  label: { fontFamily: fonts.semibold, fontSize: 15, marginBottom: 6 },
  field: {
    borderRadius: radii.button,
    borderWidth: 1,
    minHeight: buttonSpacing.height,
    paddingLeft: 14,
    flexDirection: 'row',
    alignItems: 'center',
  },
  input: { flex: 1, fontFamily: fonts.regular, fontSize: 17, paddingVertical: 12, paddingRight: 14 },
  toggle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
});
