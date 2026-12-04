import React from 'react';
import { SymbolView } from 'expo-symbols';
import { ICONS, type IconProps } from './icons';

// iOS: the real SF Symbol, so glyphs match the system's own.
export default function Icon({ name, size = 22, color, style }: IconProps) {
  return <SymbolView name={ICONS[name][0]} size={size} tintColor={color} style={[{ width: size, height: size }, style]} />;
}
