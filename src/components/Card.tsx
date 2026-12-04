import React, { type ReactNode } from 'react';
import { View, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../ThemeContext';
import { radii } from '../theme';

interface CardProps {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  padding?: number;
  selected?: boolean;
}

// A grouped surface (design spec v5): white on the light page with no border
// or shadow, like an iOS inset grouped list. `selected` outlines it in the
// accent and tints the fill.
export default function Card({ children, style, padding = 16, selected }: CardProps) {
  const { theme } = useTheme();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: selected ? theme.accentSurface : theme.surface,
          borderColor: selected ? theme.accent : theme.border,
          borderWidth: selected ? 1 : 0,
          padding,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.card },
});
