import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Platform } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import { Ionicons } from '@expo/vector-icons';
import GoogleMark from './GoogleMark';
import { useTheme } from '../ThemeContext';
import { fonts, radii, buttonSpacing, PRESS_OPACITY } from '../theme';

// "Continue with Apple" and "Continue with Google", the same 52 pt height and
// 10 pt corners as the primary button (design spec v5). iOS draws Apple's own
// button (AuthenticationServices); Android, where it doesn't exist, draws one
// to Apple's rules. Google's follows its branding: the untinted G on white.
export default function SocialButtons({ onApple, onGoogle, appleBusy, googleBusy }: {
  onApple: () => void;
  onGoogle: () => void;
  appleBusy?: boolean;
  googleBusy?: boolean;
}) {
  const { theme } = useTheme();
  const dark = theme.key === 'stage';
  const busy = appleBusy || googleBusy;
  return (
    <View style={{ gap: 12 }}>
      {Platform.OS === 'ios' ? (
        <View style={{ opacity: appleBusy ? 0.6 : 1 }} pointerEvents={busy ? 'none' : 'auto'}>
          <AppleAuthentication.AppleAuthenticationButton
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
            buttonStyle={dark ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
            cornerRadius={radii.button}
            style={styles.button}
            onPress={onApple}
          />
        </View>
      ) : (
        <TouchableOpacity activeOpacity={PRESS_OPACITY}
          onPress={onApple}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel="Continue with Apple"
          style={[styles.button, styles.row, { backgroundColor: dark ? '#FFFFFF' : '#000000' }]}
        >
          {appleBusy ? <ActivityIndicator color={dark ? '#000' : '#fff'} /> : (
            <>
              <Ionicons name="logo-apple" size={20} color={dark ? '#000' : '#fff'} />
              <Text style={[styles.label, { color: dark ? '#000' : '#fff' }]} maxFontSizeMultiplier={1.3}>Continue with Apple</Text>
            </>
          )}
        </TouchableOpacity>
      )}
      <TouchableOpacity activeOpacity={PRESS_OPACITY}
        onPress={onGoogle}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel="Continue with Google"
        style={[styles.button, styles.row, { borderWidth: 1, backgroundColor: dark ? '#131314' : '#FFFFFF', borderColor: dark ? '#8E918F' : '#747775' }]}
      >
        {googleBusy ? <ActivityIndicator color={theme.accent} /> : (
          <>
            <GoogleMark size={18} />
            <Text style={[styles.label, { color: dark ? '#E3E3E3' : '#1F1F1F' }]} maxFontSizeMultiplier={1.3}>Continue with Google</Text>
          </>
        )}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  button: { width: '100%', height: buttonSpacing.height, borderRadius: radii.button },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  label: { fontFamily: fonts.semibold, fontSize: 17 },
});
