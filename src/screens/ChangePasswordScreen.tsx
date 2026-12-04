import React, { useState } from 'react';
import { Text, ScrollView, TouchableOpacity, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen from '../components/Screen';
import Field from '../components/Field';
import GradientButton from '../components/GradientButton';
import { NavBar } from '../components/Bits';
import { useToast } from '../components/Toast';
import { useTheme } from '../ThemeContext';
import { useAuth } from '../AuthContext';
import { Cognito, CognitoError } from '../lib/cognito';
import { fonts, PRESS_OPACITY } from '../theme';
import type { RootStackParamList } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'ChangePassword'>;

// Settings › Change password (design spec v5 moves it off the Settings page).
export default function ChangePasswordScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const { user } = useAuth();
  const toast = useToast();
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setError(null);
    if (!pw.current) return setError('Enter your current password.');
    if (pw.next.length < 8) return setError('Use at least 8 characters.');
    if (pw.next !== pw.confirm) return setError("The new passwords don't match.");
    if (pw.next === pw.current) return setError('Choose a password different from your current one.');
    setSaving(true);
    try {
      await Cognito.changePassword(user!.email, pw.current, pw.next);
      toast({ title: 'Password updated.' });
      navigation.goBack();
    } catch (e) {
      const code = e instanceof CognitoError ? e.code : '';
      setError(
        code === 'NotAuthorizedException' ? 'Your current password is incorrect.'
          : code === 'LimitExceededException' ? 'Too many attempts. Please try again later.'
            : e instanceof Error ? e.message : "Couldn't update your password."
      );
      setSaving(false);
    }
  };

  return (
    <Screen padded={false} keyboardAvoiding>
      <NavBar title="Change password" onBack={() => navigation.goBack()} backLabel="Settings" />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 32, gap: 16 }}>
        <Text style={{ fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, color: theme.muted }}>
          Use at least 8 characters. You'll stay signed in on this device.
        </Text>
        <Field label="Current password" value={pw.current} onChangeText={(v) => setPw((p) => ({ ...p, current: v }))} secure showToggle autoComplete="current-password" />
        <Field label="New password" value={pw.next} onChangeText={(v) => setPw((p) => ({ ...p, next: v }))} secure showToggle autoComplete="new-password" />
        <Field label="Confirm new password" value={pw.confirm} onChangeText={(v) => setPw((p) => ({ ...p, confirm: v }))} secure showToggle autoComplete="new-password" returnKeyType="go" onSubmitEditing={() => void save()} />
        {error ? <Text accessibilityLiveRegion="polite" style={{ fontFamily: fonts.regular, fontSize: 15, color: theme.destructive }}>{error}</Text> : null}
        <View style={{ gap: 4 }}>
          <GradientButton label={saving ? 'Saving…' : 'Update password'} disabled={saving} onPress={() => void save()} />
          <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => navigation.navigate('ResetPassword', { email: user?.email })} accessibilityRole="link" style={{ minHeight: 44, justifyContent: 'center', alignSelf: 'center' }}>
            <Text style={{ fontFamily: fonts.regular, fontSize: 17, color: theme.accent }}>Forgot your current password?</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </Screen>
  );
}
