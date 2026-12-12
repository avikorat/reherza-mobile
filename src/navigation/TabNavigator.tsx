import React, { useContext, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform, Pressable, StyleSheet, Text, View, type NativeSyntheticEvent } from 'react-native';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import { Tabs, type TabSelectedEvent } from 'react-native-screens';
import {
  createNavigatorFactory,
  TabActions,
  TabRouter,
  useNavigationBuilder,
  type DefaultNavigatorOptions,
  type ParamListBase,
  type TabActionHelpers,
  type TabNavigationState,
  type TabRouterOptions,
} from '@react-navigation/native';
import {
  BottomTabBarHeightCallbackContext,
  BottomTabBarHeightContext,
  createBottomTabNavigator,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import Icon from '../components/Icon';
import { ICONS as SYMBOLS, type IconName } from '../components/icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../ThemeContext';
import { fonts, material, palette } from '../theme';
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
// iOS 26 and later: the system tab bar itself (NativeTabNavigator below), so
// the bar is Apple's Liquid Glass. Android and older iOS keep the solid pill.
const GLASS = Platform.OS === 'ios' && isLiquidGlassAvailable();
const pill = { position: 'absolute', left: PILL_INSET, right: PILL_INSET, top: 0, height: PILL_HEIGHT } as const;

type NativeTabOptions = { title?: string };

// The system tab bar (UITabBarController) under React Navigation's tab
// router. A glass view behind a JS bar is a still picture of the material:
// UIKit draws the real one, with the selected tab's glass bubble, the lens as
// it moves between tabs, and the bar adapting to what scrolls under it.
function NativeTabNavigator({
  initialRouteName,
  backBehavior,
  children,
  screenOptions,
}: DefaultNavigatorOptions<ParamListBase, TabNavigationState<ParamListBase>, NativeTabOptions, {}> & TabRouterOptions) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { state, descriptors, navigation, NavigationContent } = useNavigationBuilder<
    TabNavigationState<ParamListBase>,
    TabRouterOptions,
    TabActionHelpers<ParamListBase>,
    NativeTabOptions,
    {}
  >(TabRouter, { initialRouteName, backBehavior, children, screenOptions });
  // The last selection native confirmed: JS requests build on it, and native
  // turns down a request made before a newer tap landed.
  const provenance = useRef(0);
  const selected = state.routes[state.index].key;
  // A tab renders once first opened, as the JS navigator's lazy tabs do.
  const opened = useRef(new Set<string>()).current;
  opened.add(selected);
  return (
    <NavigationContent>
      {/* ponytail: the system bar's standard height, not measured; screens
          pad their scroll content by this plus 24 pt. */}
      <BottomTabBarHeightContext.Provider value={49 + insets.bottom}>
        <Tabs.Host
          navStateRequest={{ selectedScreenKey: selected, baseProvenance: provenance.current }}
          rejectStaleNavStateUpdates
          onTabSelected={({ nativeEvent: e }: NativeSyntheticEvent<TabSelectedEvent>) => {
            provenance.current = e.provenance;
            const route = state.routes.find((r) => r.key === e.selectedScreenKey);
            if (route && route.key !== selected) navigation.dispatch({ ...TabActions.jumpTo(route.name), target: state.key });
          }}
          colorScheme={theme.key === 'stage' ? 'dark' : 'light'}
          ios={{ tabBarTintColor: theme.text }}
        >
          {state.routes.map((route) => (
            <Tabs.Screen
              key={route.key}
              screenKey={route.key}
              title={descriptors[route.key].options.title ?? route.name}
              // Screens already pad for the bar themselves.
              ios={{ icon: { type: 'sfSymbol', name: SYMBOLS[ICONS[route.name as keyof TabParamList]][0] }, overrideScrollViewContentInsetAdjustmentBehavior: false }}
            >
              {opened.has(route.key) ? descriptors[route.key].render() : null}
            </Tabs.Screen>
          ))}
        </Tabs.Host>
      </BottomTabBarHeightContext.Provider>
    </NavigationContent>
  );
}

const NativeTab = createNavigatorFactory<TabNavigationState<ParamListBase>, NativeTabOptions, {}, typeof NativeTabNavigator>(
  NativeTabNavigator
)<TabParamList>();

// Android (Material 3 review): the NavigationBar. 80dp on surfaceContainer
// above the system bars, four destinations, the selected one's 24dp icon on a
// 64×32 primaryContainer indicator, 12sp labels. It overlays the bottom of the
// screen like the iOS bar, so screens pad by useBottomTabBarHeight the same way.
function MaterialNavigationBar({ state, descriptors, navigation, insets }: BottomTabBarProps) {
  const { theme } = useTheme();
  const reportHeight = useContext(BottomTabBarHeightCallbackContext);
  // Material hides the bar while the keyboard is up, so it never rides on it.
  const [keyboard, setKeyboard] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboard(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  if (keyboard) return null;
  return (
    <View
      onLayout={(e) => reportHeight?.(e.nativeEvent.layout.height)}
      accessibilityRole="tablist"
      style={[nav.bar, { backgroundColor: theme.tabBar, paddingBottom: insets.bottom }]}
    >
      {state.routes.map((route, i) => {
        const focused = state.index === i;
        const { options } = descriptors[route.key];
        const label = options.title ?? route.name;
        const onPress = () => {
          const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) navigation.navigate(route.name);
        };
        return (
          <Pressable
            key={route.key}
            onPress={onPress}
            onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={label}
            style={nav.item}
          >
            <View style={[nav.indicator, focused && { backgroundColor: theme.accentSurface }]}>
              <Icon name={ICONS[route.name as keyof TabParamList]} size={24} color={focused ? theme.accent : theme.muted} />
            </View>
            <Text numberOfLines={1} style={[nav.label, { color: theme.text, ...(focused ? fonts.bold : fonts.medium) }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const nav = StyleSheet.create({
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', paddingTop: 12, minHeight: 80 },
  item: { flex: 1, alignItems: 'center', gap: 4, paddingBottom: 16 },
  indicator: { width: 64, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 12, lineHeight: 16 },
});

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
  // The web's top-level destinations: Dashboard, the Reherza Library,
  // History and Settings (the account menu's other entries live inside).
  const screens = (
    <>
      <Tab.Screen name="Home" component={HomeScreen} options={{ title: 'Dashboard' }} />
      <Tab.Screen name="Library" component={PlayhouseScreen} />
      <Tab.Screen name="History" component={HistoryScreen} />
      <Tab.Screen name="Settings" component={ProfileScreen} />
    </>
  );
  if (GLASS) return <NativeTab.Navigator>{screens}</NativeTab.Navigator>;
  return (
    <Tab.Navigator
      tabBar={material ? (props) => <MaterialNavigationBar {...props} /> : undefined}
      screenOptions={({ route }) => ({
        headerShown: false,
        // iOS (design review v7): the selected tab in navy on a grey capsule.
        tabBarActiveTintColor: theme.text,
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
          paddingTop: 4,
          paddingBottom: bottomGap + 4,
          paddingHorizontal: PILL_INSET + 6,
        },
        tabBarBackground: () => <View style={[pill, { borderRadius: PILL_HEIGHT / 2, backgroundColor: theme.tabBar }]} />,
        // The selected tab's capsule: a darker grey on the solid pill.
        tabBarActiveBackgroundColor: theme.key === 'stage' ? 'rgba(255,255,255,0.12)' : palette.slate200,
        // The selected capsule pads its icon and label in from its edges, so
        // the label never sits on the capsule's curve. Labels keep their size,
        // as the system tab bar's do: Dynamic Type would push them out of the
        // fixed-height bar.
        tabBarItemStyle: { borderRadius: (PILL_HEIGHT - 8) / 2, marginHorizontal: 2, paddingTop: 6, paddingBottom: 7 },
        tabBarLabel: ({ focused, color, children }) => (
          <Text allowFontScaling={false} style={{ ...(focused ? fonts.bold : fonts.medium), fontSize: 11, lineHeight: 14, marginTop: 1, color }}>{children}</Text>
        ),
        tabBarAllowFontScaling: false,
        tabBarIcon: ({ color }) => <Icon name={ICONS[route.name]} size={22} color={color} />,
      })}
    >
      {screens}
    </Tab.Navigator>
  );
}
