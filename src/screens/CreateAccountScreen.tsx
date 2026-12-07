import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, TextInput } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Icon from '../components/Icon';
import Screen from '../components/Screen';
import Card from '../components/Card';
import Field from '../components/Field';
import GradientButton from '../components/GradientButton';
import SocialButtons from '../components/SocialButtons';
import { Logo } from '../components/Bits';
import { useTheme } from '../ThemeContext';
import { useAuth } from '../AuthContext';
import { ApiError, Auth, Waitlist } from '../api';
import { CognitoError } from '../lib/cognito';
import { useSocialAuth } from '../lib/socialAuth';
import { LEGAL_DOCUMENTS } from '../legal';
import { toE164 } from '../lib/format';
import { fonts, radii, palette, PRESS_OPACITY, material } from '../theme';
import type { RootStackParamList } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'CreateAccount'>;

// The web's friendlyError for Cognito sign-up refusals.
function friendly(e: unknown): string {
  if (e instanceof CognitoError) {
    if (e.code === 'InvalidPasswordException') {
      const raw = e.message;
      const needs: string[] = [];
      if (/not long enough|length|8 char/i.test(raw)) needs.push('at least 8 characters');
      if (/uppercase/i.test(raw)) needs.push('an uppercase letter');
      if (/lowercase/i.test(raw)) needs.push('a lowercase letter');
      if (/numeric|number|digit/i.test(raw)) needs.push('a number');
      if (/symbol|special/i.test(raw)) needs.push('a symbol');
      if (needs.length) return `Your password needs ${needs.length > 1 ? `${needs.slice(0, -1).join(', ')} and ${needs[needs.length - 1]}` : needs[0]}.`;
    }
    if (e.code === 'UsernameExistsException') return 'An account with this email already exists — try signing in instead.';
    if (e.code === 'InvalidParameterException' && /phone/i.test(e.message)) return 'Enter a valid phone number, including the country code.';
    if (e.code === 'LimitExceededException' || e.code === 'TooManyRequestsException') return 'Too many attempts. Please wait a moment and try again.';
  }
  return e instanceof Error ? e.message : 'Registration failed.';
}

// The web's /register.
export default function CreateAccountScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const { signUp, signInWithCognito } = useAuth();
  const [form, setForm] = useState({ first: '', last: '', email: '', phone: '', password: '' });
  const [errors, setErrors] = useState<Partial<Record<'first' | 'email' | 'phone' | 'password' | 'legal' | 'form' | 'social', string>>>({});
  const [busy, setBusy] = useState(false);
  // Explicit, unticked-by-default consent; the server enforces it too.
  const [accepted, setAccepted] = useState(false);
  const [signupOpen, setSignupOpen] = useState<boolean | null>(null);
  const [waitlistEmail, setWaitlistEmail] = useState('');
  const [joining, setJoining] = useState(false);
  const [joined, setJoined] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    Auth.signupStatus().then((r) => setSignupOpen(r.open)).catch(() => setSignupOpen(true));
  }, []);

  const joinWaitlist = async () => {
    setJoining(true);
    try {
      await Waitlist.join(waitlistEmail.trim());
      setJoined(true);
    } catch (e) {
      setErrors({ form: e instanceof Error ? e.message : 'Could not join the waitlist.' });
    } finally {
      setJoining(false);
    }
  };

  // A first-time Google/Apple sign-in creates an account, so it needs the
  // same acceptance first.
  const requireAcceptance = (): boolean => {
    if (accepted) { setErrors({}); return true; }
    setErrors({ legal: 'You must accept the agreements to continue', social: 'Tick the agreement box above first.' });
    return false;
  };
  const onSocialToken = async (idToken: string) => {
    await signInWithCognito(idToken);
    navigation.reset({ index: 0, routes: [{ name: 'Main' }] });
  };
  const onSocialError = (e: Error) => setErrors({ social: e.message });
  const google = useSocialAuth('Google', onSocialToken, onSocialError);
  const apple = useSocialAuth('SignInWithApple', onSocialToken, onSocialError);
  // Release builds hide social sign-in unless it is configured. iOS offers
  // Apple beside Google (App Store 4.8); Android is email + Google.
  const showSocial = __DEV__ || (google.available && (material || apple.available));

  const submit = async () => {
    const e: typeof errors = {};
    if (!form.first.trim()) e.first = 'First name is required';
    if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) e.email = 'Enter a valid email';
    const phone = form.phone.trim() ? toE164(form.phone) : null;
    if (!form.phone.trim()) e.phone = 'Phone number is required';
    else if (!phone) e.phone = 'Enter a valid phone number';
    if (form.password.length < 8) e.password = 'At least 8 characters';
    if (!accepted) e.legal = 'You must accept the agreements below to continue';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      const res = await signUp(form.first, form.last, form.email.trim().toLowerCase(), form.password, phone!);
      if (res.status === 'signedIn') navigation.reset({ index: 0, routes: [{ name: 'Main' }] });
      else navigation.navigate('VerifyEmail', { destination: res.destination ?? res.email });
    } catch (err) {
      if (err instanceof ApiError && (err.body as { code?: string } | null)?.code === 'signups_closed') {
        setSignupOpen(false);
      } else if (err instanceof ApiError && err.status === 422) {
        // The server's required versions are ahead of this build's registry.
        setErrors({ form: 'The terms have been updated. Please update Reherza to continue.' });
      } else {
        setErrors({ form: friendly(err) });
      }
    } finally {
      setBusy(false);
    }
  };

  const err = (k: keyof typeof errors) => (errors[k] ? <Text style={[styles.fieldError, { color: theme.destructive }]}>{errors[k]}</Text> : null);

  // The Sign In layout with the sign-up fields the server requires (first and
  // last name, phone) and the terms box kept (Android: Material review, 12;
  // iOS: design review v7, 12). No back control: system Back or the swipe, and
  // "Already registered? Sign in", lead back.
  return (
    <Screen keyboardAvoiding padded={false}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 36, paddingBottom: 32, gap: material ? 12 : 16 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <View style={{ alignItems: 'center', marginBottom: material ? 12 : 8 }}>
          <Logo height={60} />
          <Text style={[styles.h1, { color: theme.text }]} accessibilityRole="header">Create your account</Text>
        </View>

        {signupOpen === false ? (
          <Card padding={20} style={{ gap: 14 }}>
            <View style={{ alignItems: 'center' }}>
              <Text style={{ ...fonts.semibold, fontSize: 17, color: theme.text }}>Signups are full right now</Text>
              <Text style={{ ...fonts.regular, fontSize: 15, lineHeight: 21, color: theme.muted, textAlign: 'center', marginTop: 4 }}>
                We've hit our current capacity. Join the waitlist and we'll email you the moment a spot opens up.
              </Text>
            </View>
            {joined ? (
              <Text style={{ ...fonts.semibold, fontSize: 15, color: theme.success, textAlign: 'center' }}>You're on the list. We'll be in touch.</Text>
            ) : (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  value={waitlistEmail}
                  onChangeText={setWaitlistEmail}
                  placeholder="Email address"
                  placeholderTextColor={theme.muted}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoComplete="email"
                  accessibilityLabel="Email"
                  style={[styles.inline, { borderColor: theme.border, color: theme.text, backgroundColor: theme.surface }]}
                />
                <GradientButton small label={joining ? '…' : 'Join'} disabled={joining || !waitlistEmail.trim()} onPress={joinWaitlist} />
              </View>
            )}
            {err('form')}
          </Card>
        ) : (
          <>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}><Field label="First name" value={form.first} onChangeText={set('first')} placeholder="First" autoComplete="name-given" autoCapitalize="words" />{err('first')}</View>
              <View style={{ flex: 1 }}><Field label="Last name" value={form.last} onChangeText={set('last')} placeholder="Last" autoComplete="name-family" autoCapitalize="words" /></View>
            </View>
            <View><Field label="Email" value={form.email} onChangeText={set('email')} placeholder="Email address" keyboardType="email-address" autoComplete="email" />{err('email')}</View>
            <View><Field label="Phone number" value={form.phone} onChangeText={set('phone')} placeholder="Phone number" keyboardType="phone-pad" autoComplete="tel" />{err('phone')}</View>
            <View>
              <Field label="Password" value={form.password} onChangeText={set('password')} secure showToggle placeholder="Create password" autoComplete="new-password" />
              {err('password') ?? (material
                ? <Text style={[styles.hint, { color: theme.accent, textAlign: 'right', ...fonts.medium, marginTop: 2 }]}>At least 8 characters</Text>
                : <Text style={[styles.hint, { color: theme.muted, textAlign: 'right' }]}>At least 8 characters</Text>)}
            </View>

            <TouchableOpacity activeOpacity={PRESS_OPACITY}
              onPress={() => { setAccepted((a) => !a); setErrors((x) => ({ ...x, legal: undefined, social: undefined })); }}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: accepted }}
              accessibilityLabel="I have read and agree to the Reherza agreements"
              style={styles.consentRow}
            >
              <View style={[styles.checkbox, accepted ? { backgroundColor: theme.accent, borderColor: theme.accent } : { borderColor: theme.borderStrong }]}>
                {accepted ? <Icon name="check" size={14} color={theme.onAccent} /> : null}
              </View>
              <Text style={{ flex: 1, ...fonts.regular, fontSize: 13, lineHeight: 19, color: theme.muted }}>
                I have read and agree to the{' '}
                {LEGAL_DOCUMENTS.map((d, i) => (
                  <Text key={d.id}>
                    {i > 0 ? (i === LEGAL_DOCUMENTS.length - 1 ? ', and ' : ', ') : ''}
                    <Text style={{ color: theme.accent, ...fonts.semibold }} onPress={() => navigation.navigate('Legal', { docId: d.id })}>{d.title}</Text>
                  </Text>
                ))}
                .
              </Text>
            </TouchableOpacity>
            {err('legal')}
            {err('form')}

            <GradientButton label={busy ? 'Creating account…' : 'Create account'} disabled={busy} onPress={submit} />

            {showSocial ? (
              <>
                <View style={styles.divider}>
                  <View style={[styles.rule, { backgroundColor: theme.divider }]} />
                  <Text style={{ ...fonts.regular, fontSize: material ? 14 : 13, color: theme.muted }}>or</Text>
                  <View style={[styles.rule, { backgroundColor: theme.divider }]} />
                </View>
                <SocialButtons
                  appleBusy={apple.busy}
                  googleBusy={google.busy}
                  onApple={() => { if (requireAcceptance() && apple.available) apple.prompt(); }}
                  onGoogle={() => { if (requireAcceptance() && google.available) google.prompt(); }}
                />
                {err('social')}
              </>
            ) : null}
          </>
        )}

        <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => (navigation.canGoBack() ? navigation.goBack() : navigation.navigate('SignIn'))} accessibilityRole="link" style={styles.switchRow}>
          <Text style={{ ...fonts.regular, fontSize: 15, color: theme.accent }}>Already registered? Sign in</Text>
        </TouchableOpacity>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  h1: { ...fonts.bold, fontSize: 28, marginTop: material ? 28 : 20 },
  fieldError: { ...fonts.medium, fontSize: 13, marginTop: 6 },
  hint: { ...fonts.regular, fontSize: 13, marginTop: 6 },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rule: { flex: 1, height: material ? 1 : StyleSheet.hairlineWidth },
  consentRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, minHeight: 44 },
  checkbox: { width: 22, height: 22, borderRadius: radii.sm, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  inline: { flex: 1, borderWidth: 1, borderRadius: radii.button, paddingHorizontal: 12, minHeight: 44, ...fonts.regular, fontSize: 17 },
  switchRow: { alignSelf: 'center', minHeight: 44, justifyContent: 'center' },
});
