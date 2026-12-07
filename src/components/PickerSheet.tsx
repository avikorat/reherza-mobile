import React from 'react';
import { Modal, View, Text, TouchableOpacity, ScrollView, StyleSheet } from 'react-native';
import Icon from './Icon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../ThemeContext';
import { fonts, PRESS_OPACITY, material, md } from '../theme';

// A bottom sheet standing in for the web's <select>.
export default function PickerSheet<T extends string>({
  open, title, options, value, onPick, onClose,
}: {
  open: boolean;
  title: string;
  options: Array<{ value: T; label: string }>;
  value?: T | null;
  onPick: (v: T) => void;
  onClose: () => void;
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, material && styles.mdSheet, { backgroundColor: material ? theme.surfaceAlt : theme.surface, paddingBottom: insets.bottom + 12 }]}>
        {/* Android: Material's modal bottom sheet, drag handle and title. */}
        {material ? <View style={[styles.handle, { backgroundColor: theme.borderStrong }]} /> : null}
        <Text style={material ? [md.titleMedium, { color: theme.text, paddingHorizontal: 24, paddingVertical: 12 }] : { ...fonts.bold, fontSize: 15, color: theme.text, padding: 18, paddingBottom: 8 }}>{title}</Text>
        <ScrollView>
          {options.map((o) => {
            const on = o.value === value;
            return (
              <TouchableOpacity activeOpacity={PRESS_OPACITY}
                key={o.value}
                onPress={() => { onPick(o.value); onClose(); }}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={[styles.row, { borderTopColor: theme.divider }, material && styles.mdRow]}
              >
                <Text style={material ? [md.bodyLarge, { flex: 1, color: on ? theme.accent : theme.text }, on && { ...fonts.medium }] : { flex: 1, ...(on ? fonts.bold : fonts.regular), fontSize: 14.5, color: on ? theme.accent : theme.text }}>{o.label}</Text>
                {on ? <Icon name="check" size={18} color={theme.accent} /> : null}
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.4)' },
  sheet: { maxHeight: '70%', borderTopLeftRadius: 20, borderTopRightRadius: 20 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 50, paddingHorizontal: 18, borderTopWidth: 1 },
  mdSheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  mdRow: { minHeight: 56, paddingHorizontal: 24, borderTopWidth: 0 },
  handle: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2, marginTop: 16, marginBottom: 6, opacity: 0.6 },
});
