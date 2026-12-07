import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen from '../components/Screen';
import Field from '../components/Field';
import GradientButton from '../components/GradientButton';
import SocialButtons from '../components/SocialButtons';
import { Logo } from '../components/Bits';
import { useToast } from '../components/Toast';
import { useTheme } from '../ThemeContext';
import { useAuth } from '../AuthContext';
import { useSocialAuth } from '../lib/socialAuth';
import { ApiError } from '../api';
import { CognitoError } from '../lib/cognito';
import { fonts, PRESS_OPACITY, material } from '../theme';
import type { RootStackParamList } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'SignIn'>;

const UNCONFIGURED_MESSAGE =
  'Set EXPO_PUBLIC_COGNITO_DOMAIN and EXPO_PUBLIC_COGNITO_CLIENT_ID (see src/config.ts) to enable social sign-in through AWS Cognito.';

export default function SignInScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const { signIn, signInWithCognito } = useAuth();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onSocialToken = async (idToken: string) => {
    await signInWithCognito(idToken);
    navigation.reset({ index: 0, routes: [{ name: 'Main' }] });
  };
  const onSocialError = (e: Error) => {
    // 422 = the server refused to CREATE an account because no legal acceptance
    // came with it. Signing in an existing user never hits this, so it means
    // this is a first-time account — which belongs on Create Account, where the
    // terms are shown and accepted.
    if (e instanceof ApiError && e.status === 422) {
      setError('Looks like you\'re new here — create an account to review and accept the terms.');
      return;
    }
    setError(e.message);
  };

  const google = useSocialAuth('Google', onSocialToken, onSocialError);
  const apple = useSocialAuth('SignInWithApple', onSocialToken, onSocialError);
  // iOS offers Apple beside Google (App Store 4.8); Android is email + Google.
  const showSocial = __DEV__ || (google.available && (material || apple.available));

  const submit = async () => {
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signIn(email.trim(), password);
      navigation.reset({ index: 0, routes: [{ name: 'Main' }] });
    } catch (e) {
      // Signed up but never redeemed the emailed code. AuthContext has already
      // re-armed the pending sign-up, so VerifyEmail can finish it — the
      // password it needs is in memory, not in the route params.
      if (e instanceof CognitoError && e.code === 'UserNotConfirmedException') {
        setBusy(false);
        toast({ title: 'Please verify your email first — check your inbox for the code.', variant: 'destructive' });
        navigation.navigate('VerifyEmail', {});
        return;
      }
      setError(e instanceof CognitoError && e.code === 'NotAuthorizedException' ? 'Invalid email or password' : e instanceof Error ? e.message : 'Invalid email or password');
    } finally {
      setBusy(false);
    }
  };

  // Design spec v5, screen 01: logo, heading, email and password, then the
  // Apple and Google buttons under "or", all at the same 52 pt size. Android
  // (Material review, 01): the same order, Google only.
  return (
    <Screen keyboardAvoiding>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: material ? 36 : 40, paddingBottom: 32, gap: material ? 12 : 16 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View style={{ alignItems: 'center', marginBottom: material ? 12 : 8 }}>
          <Logo height={60} />
          <Text style={[styles.h1, { color: theme.text }]} accessibilityRole="header">Welcome back</Text>
        </View>

        <Field label="Email" value={email} onChangeText={setEmail} placeholder="Email address" keyboardType="email-address" autoComplete="email" returnKeyType="next" />
        <View>
          <Field label="Password" value={password} onChangeText={setPassword} secure showToggle placeholder="Enter password" autoComplete="password" returnKeyType="go" onSubmitEditing={submit} />
          <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => navigation.navigate('ResetPassword', { email })} accessibilityRole="link" hitSlop={material ? 12 : 8} style={[styles.forgot, material && styles.forgotMd]}>
            <Text style={{ ...(material ? fonts.medium : fonts.regular), fontSize: material ? 14 : 15, color: theme.accent }}>Forgot password?</Text>
          </TouchableOpacity>
        </View>

        {error ? <Text style={[styles.error, { color: theme.destructive }]} accessibilityLiveRegion="polite">{error}</Text> : null}

        <GradientButton label={busy ? 'Signing in…' : 'Sign In'} disabled={busy} onPress={submit} />

        {showSocial ? (
          <>
            <View style={styles.divider}>
              <View style={[styles.rule, { backgroundColor: theme.divider }]} />
              <Text style={[styles.or, { color: theme.muted }]}>or</Text>
              <View style={[styles.rule, { backgroundColor: theme.divider }]} />
            </View>
            <SocialButtons
              appleBusy={apple.busy}
              googleBusy={google.busy}
              onApple={() => (apple.available ? apple.prompt() : setError(UNCONFIGURED_MESSAGE))}
              onGoogle={() => (google.available ? google.prompt() : setError(UNCONFIGURED_MESSAGE))}
            />
          </>
        ) : null}

        <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => navigation.navigate('CreateAccount')} accessibilityRole="link" style={styles.switchRow}>
          <Text style={{ ...fonts.regular, fontSize: 15, color: theme.accent }}>New to Reherza? Sign up</Text>
        </TouchableOpacity>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  h1: { ...fonts.bold, fontSize: 28, marginTop: material ? 28 : 20 },
  forgot: { alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center' },
  forgotMd: { minHeight: 24, marginTop: 2, marginBottom: 12 },
  error: { ...fonts.semibold, fontSize: 14, textAlign: 'center' },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rule: { flex: 1, height: material ? 1 : StyleSheet.hairlineWidth },
  or: { ...fonts.regular, fontSize: material ? 14 : 13 },
  switchRow: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
});
