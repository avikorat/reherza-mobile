import React, { type ReactNode } from 'react';
import { View, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { useTheme } from '../ThemeContext';
import { radii, material, mdShape } from '../theme';

interface CardProps {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  padding?: number;
  selected?: boolean;
}

// A grouped surface: the neutral fill on the white page, no border or shadow.
// `selected` outlines it in the accent and tints the fill.
export default function Card({ children, style, padding = 16, selected }: CardProps) {
  const { theme } = useTheme();
  return (
    <View
      style={[
        styles.card,
        {
          // A filled container on the neutral surface (iOS v7 #F3F4F5,
          // Android surfaceContainer #F1F3F5).
          backgroundColor: selected ? theme.accentSurface : theme.surfaceAlt,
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
  card: { borderRadius: material ? mdShape.card : radii.card },
});
