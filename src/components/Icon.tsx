import React from 'react';
import { MaterialIcons } from '@expo/vector-icons';
import { ICONS, type IconProps } from './icons';

// Android: Google's Material icon for the same meaning (see icons.ts). A
// separate file from Icon.ios.tsx so the Android bundle never loads SF Symbols.
export default function Icon({ name, size = 22, color, style }: IconProps) {
  return <MaterialIcons name={ICONS[name][1]} size={size} color={color} style={style} />;
}
