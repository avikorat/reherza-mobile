import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import * as Notifications from 'expo-notifications';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useFonts, Roboto_400Regular, Roboto_500Medium, Roboto_700Bold } from '@expo-google-fonts/roboto';
import { Inter_700Bold } from '@expo-google-fonts/inter';

import { ThemeProvider } from './src/ThemeContext';
import { AuthProvider, useAuth } from './src/AuthContext';
import { ToastProvider } from './src/components/Toast';
import ReherzaSplash from './src/components/splash/ReherzaSplash';
import RootNavigator from './src/navigation/RootNavigator';
import { setUnauthorizedHandler } from './src/api';
import { configureNotifications, openFromNotification, syncPush } from './src/lib/notifications';
import { startStore } from './src/lib/store';
import type { RootStackParamList } from './src/types';
import { themes } from './src/theme';

configureNotifications();

SplashScreen.preventAutoHideAsync().catch(() => {});
// Two-step launch: the OS shows the static closed-curtain tile (app.json),
// then ReherzaSplash draws the same frame and hides it, so the handoff must
// be instant rather than a fade.
SplashScreen.setOptions({ duration: 0, fade: false });

const navigation = createNavigationContainerRef<RootStackParamList>();

function Root({ fontsLoaded }: { fontsLoaded: boolean }) {
  const { restoring, user, signOut } = useAuth();

  // The session stopped being valid (it expired, e.g. while the app was opened
  // offline as the last signed-in user): sign out and go to Sign In.
  useEffect(() => {
    if (!user) return;
    setUnauthorizedHandler(() => {
      setUnauthorizedHandler(null);
      void signOut();
      if (navigation.isReady()) navigation.resetRoot({ index: 0, routes: [{ name: 'SignIn' }] });
    });
    return () => setUnauthorizedHandler(null);
  }, [user, signOut]);

  // The animated splash plays over the app and leaves once the navigator has
  // rendered its first screen (fonts in, stored session restored, so a
  // signed-in user starts on Main).
  const [navReady, setNavReady] = useState(false);
  const [splashDone, setSplashDone] = useState(false);

  // Keep this phone's push registration current for the signed-in account
  // (only once notifications are allowed; this never prompts).
  useEffect(() => {
    if (user) void syncPush();
  }, [user?.id]);

  // Purchases belong to the signed-in account, so each account gets its own flow.
  useEffect(() => (user ? startStore() : undefined), [user?.id]);

  // A tapped notification, including the one that launched the app, opens
  // the screen it's about once the navigator is up.
  const tapped = Notifications.useLastNotificationResponse();
  const handled = useRef<Notifications.NotificationResponse | null>(null);
  useEffect(() => {
    if (!tapped || !navReady || !user || handled.current === tapped) return;
    handled.current = tapped;
    openFromNotification(tapped, navigation);
    Notifications.clearLastNotificationResponse();
  }, [tapped, navReady, user]);

  return (
    <View style={{ flex: 1, backgroundColor: themes.light.bg }}>
      {fontsLoaded && !restoring && (
        <NavigationContainer ref={navigation} onReady={() => setNavReady(true)}>
          <RootNavigator />
        </NavigationContainer>
      )}
      {/* Fonts first: the wordmark is Inter; the native splash covers the wait. */}
      {fontsLoaded && !splashDone && <ReherzaSplash appReady={navReady} onFinish={() => setSplashDone(true)} />}
    </View>
  );
}

export default function App() {
  // iOS uses the system font (SF Pro); Android loads Roboto, Material's
  // typeface, as its design review asks (see src/theme.ts).
  const [fontsLoaded] = useFonts({
    Roboto_400Regular,
    Roboto_500Medium,
    Roboto_700Bold,
    Inter_700Bold,
  });

  return (
    <SafeAreaProvider>
      <ThemeProvider initial="light">
        <AuthProvider>
          <ToastProvider>
            <Root fontsLoaded={fontsLoaded} />
          </ToastProvider>
        </AuthProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
