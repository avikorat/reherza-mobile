import React, { useEffect } from 'react';
import { Platform, View } from 'react-native';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import Icon from '../components/Icon';
import type { IconName } from '../components/icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../ThemeContext';
import { fonts } from '../theme';
import type { TabParamList } from '../types';
import { ensureOfflineSpeechModel } from '../lib/speech';
import { ensureLocalModels } from '../lib/localStt';

import HomeScreen from '../screens/HomeScreen';
import PlayhouseScreen from '../screens/PlayhouseScreen';
import HistoryScreen from '../screens/HistoryScreen';
import ProfileScreen from '../screens/ProfileScreen';

const Tab = createBottomTabNavigator<TabParamList>();

const ICONS: Record<keyof TabParamList, IconName> = {
  Home: 'home',
  Library: 'library',
  History: 'history',
  Settings: 'settings',
};

// Design spec v5: a floating rounded bar inset from the screen edges, the
// active tab on a Highlight Blue pill.
const PILL_HEIGHT = 64;
const PILL_INSET = 16;
// iOS 26 and later: the bar is Liquid Glass, Apple's own material, as the
// system tab bar is. Android and older iOS keep the solid pill.
const GLASS = Platform.OS === 'ios' && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
const pill = { position: 'absolute', left: PILL_INSET, right: PILL_INSET, top: 0, height: PILL_HEIGHT } as const;

export default function TabNavigator() {
  const { theme } = useTheme();
  // The pill sits just above the home indicator, or 12 pt off the bottom
  // edge on a phone without one.
  const insets = useSafeAreaInsets();
  const bottomGap = Math.max(insets.bottom - 8, 12);
  // Signed in: get on-device speech recognition onto the phone now, so it's
  // ready before the first scene. Our own models (Vosk and the VAD, ~41 MB)
  // run the Rehearsal Room. Self-Tape always uses the phone's recognizer (the
  // camera holds the mic), so on Android Google's offline model is wanted too:
  // without it Self-Tape falls back to Google's network recognizer, which
  // drops words after a pause and doesn't work offline.
  useEffect(() => {
    void ensureLocalModels();
    void ensureOfflineSpeechModel();
  }, []);
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: theme.accent,
        tabBarInactiveTintColor: theme.muted,
        // The bar spans the bottom edge but draws nothing itself; the pill is
        // its background. Its height includes the gap under the pill, so
        // useBottomTabBarHeight still tells a screen how much to pad.
        tabBarStyle: {
          position: 'absolute',
          backgroundColor: 'transparent',
          borderTopWidth: 0,
          elevation: 0,
          height: PILL_HEIGHT + bottomGap,
          paddingTop: 6,
          paddingBottom: bottomGap + 6,
          paddingHorizontal: PILL_INSET + 6,
        },
        tabBarBackground: () =>
          GLASS ? (
            <GlassView glassEffectStyle="regular" colorScheme={theme.key === 'stage' ? 'dark' : 'light'} style={[pill, { borderRadius: PILL_HEIGHT / 2 }]} />
          ) : (
            <View
              style={[pill, {
                borderRadius: 22, backgroundColor: theme.tabBar,
                shadowColor: '#0A1020', shadowOpacity: theme.key === 'stage' ? 0 : 0.1, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 8,
              }]}
            />
          ),
        // On glass the selected tab's capsule is a see-through tint, as on the
        // system bar; on the solid pill it's Highlight Blue.
        tabBarActiveBackgroundColor: GLASS ? theme.accentBg : theme.accentSurface,
        tabBarItemStyle: { borderRadius: GLASS ? (PILL_HEIGHT - 12) / 2 : 16, marginHorizontal: 2 },
        tabBarLabelStyle: { fontFamily: fonts.semibold, fontSize: 11 },
        tabBarIcon: ({ color }) => <Icon name={ICONS[route.name]} size={22} color={color} />,
      })}
    >
      {/* The web's top-level destinations: Dashboard, the Reherza Library,
          History and Settings (the account menu's other entries live inside). */}
      <Tab.Screen name="Home" component={HomeScreen} options={{ title: 'Dashboard' }} />
      <Tab.Screen name="Library" component={PlayhouseScreen} />
      <Tab.Screen name="History" component={HistoryScreen} />
      <Tab.Screen name="Settings" component={ProfileScreen} />
    </Tab.Navigator>
  );
}
