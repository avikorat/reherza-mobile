import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import GoogleMark from './GoogleMark';
import { useTheme } from '../ThemeContext';
import { fonts, radii, buttonSpacing, PRESS_OPACITY, material, mdShape } from '../theme';

// iOS: "Continue with Apple" and "Continue with Google", the same 52 pt height
// and 10 pt corners as the primary button (design spec v5). Apple's is its own
// button (AuthenticationServices); Google's follows its branding: the
// untinted G on white. Android offers Google only.
export default function SocialButtons({ onApple, onGoogle, appleBusy, googleBusy }: {
  onApple?: () => void;
  onGoogle: () => void;
  appleBusy?: boolean;
  googleBusy?: boolean;
}) {
  const { theme } = useTheme();
  const dark = theme.key === 'stage';
  const busy = appleBusy || googleBusy;
  // Android (Material 3 review): email + Google only. Google's own light
  // button (white, #747775 outline, #1F1F1F Roboto Medium label, the
  // untinted G) on the review's stadium.
  if (material) {
    return (
      <TouchableOpacity activeOpacity={PRESS_OPACITY}
        onPress={onGoogle}
        disabled={busy}
        accessibilityRole="button"
        accessibilityLabel="Continue with Google"
        style={[styles.button, styles.row, { borderRadius: mdShape.stadium, borderWidth: 1, backgroundColor: dark ? '#131314' : '#FFFFFF', borderColor: dark ? '#8E918F' : '#747775' }]}
      >
        {googleBusy ? <ActivityIndicator color={theme.accent} /> : (
          <>
            <GoogleMark size={18} />
            <Text style={[styles.label, { ...fonts.medium, fontSize: 15, color: dark ? '#E3E3E3' : '#1F1F1F' }]}>Continue with Google</Text>
          </>
        )}
      </TouchableOpacity>
    );
  }
  return (
    <View style={{ gap: 12 }}>
      <View style={{ opacity: appleBusy ? 0.6 : 1 }} pointerEvents={busy ? 'none' : 'auto'}>
        <AppleAuthentication.AppleAuthenticationButton
          buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
          buttonStyle={dark ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
          cornerRadius={radii.button}
          style={styles.button}
          onPress={() => onApple?.()}
        />
      </View>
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
  label: { ...fonts.semibold, fontSize: 17 },
});
