import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Modal, TextInput } from 'react-native';
import Icon from '../components/Icon';
import type { IconName } from '../components/icons';
import { CommonActions, useFocusEffect, type CompositeScreenProps } from '@react-navigation/native';
import { useBottomTabBarHeight, type BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen, { SCREEN_EDGES_TABS } from '../components/Screen';
import Card from '../components/Card';
import OutlineButton from '../components/OutlineButton';
import DiagSheet from '../components/DiagSheet';
import Onboarding, { useOnboarding } from '../components/Onboarding';
import { useToast } from '../components/Toast';
import { useTheme } from '../ThemeContext';
import { useAuth } from '../AuthContext';
import { Auth, Feedback } from '../api';
import { deleteUserData } from '../lib/offline';
import { cognitoConfigured } from '../lib/cognito';
import { LEGAL_DOCUMENTS } from '../legal';
import { fonts, radii, PRESS_OPACITY, controlPill } from '../theme';
import type { RootStackParamList, TabParamList } from '../types';

type Props = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'Settings'>,
  NativeStackScreenProps<RootStackParamList>
>;

const DELETE_WORD = 'DELETE';
const initials = (name?: string) =>
  (name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || 'U';

function Row({ label, value, icon, onPress, last, danger }: { label: string; value?: string; icon?: IconName; onPress: () => void; last?: boolean; danger?: boolean }) {
  const { theme } = useTheme();
  return (
    <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={onPress} accessibilityRole="button" accessibilityLabel={value ? `${label}, ${value}` : label} style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.divider }]}>
      {icon ? <Icon name={icon} size={20} color={danger ? theme.destructive : theme.accent} /> : null}
      <Text style={[styles.rowLabel, { color: danger ? theme.destructive : theme.text, flex: 1 }]}>{label}</Text>
      {value ? <Text style={{ fontFamily: fonts.regular, fontSize: 17, color: theme.muted }}>{value}</Text> : null}
      {danger ? null : <Icon name="forward" size={16} color={theme.muted} />}
    </TouchableOpacity>
  );
}

function Group({ title, children }: { title?: string; children: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      {title ? <Text style={[styles.groupLabel, { color: theme.muted }]} accessibilityRole="header">{title}</Text> : null}
      <Card padding={0}>{children}</Card>
    </View>
  );
}

// The web's /settings (Profile, Change password, Session, Delete account) plus
// the account menu's other entries, which on a phone live here.
export default function ProfileScreen({ navigation }: Props) {
  const { theme, mode, toggle } = useTheme();
  const tabBarHeight = useBottomTabBarHeight();
  const { user, signOut } = useAuth();
  const toast = useToast();
  const onboarding = useOnboarding();
  const [feedbackOn, setFeedbackOn] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);

  useFocusEffect(
    useCallback(() => {
      Feedback.eligibility().then((e) => setFeedbackOn(e.enabled)).catch(() => setFeedbackOn(false));
    }, [])
  );

  const doSignOut = async () => {
    await signOut();
    navigation.dispatch(CommonActions.reset({ index: 0, routes: [{ name: 'SignIn' }] }));
  };

  // Apple 5.1.1(v): account deletion in-app. Typed confirmation, as on the web.
  const deleteAccount = async () => {
    if (typed !== DELETE_WORD) return;
    setDeleting(true);
    try {
      await Auth.deleteAccount();
      // Its scripts, voices and recordings kept on this phone go too.
      if (user) await deleteUserData(user.id);
      toast({ title: 'Your account has been deleted.' });
      setDeleteOpen(false);
      await doSignOut();
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : "Couldn't delete your account. Please try again.", variant: 'destructive' });
      setDeleting(false);
    }
  };

  return (
    <Screen padded={false} edges={SCREEN_EDGES_TABS} keyboardAvoiding>
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: tabBarHeight + 24, gap: 20 }}
      >
        {/* Long-press: the app's diagnostics log (for testers), kept across restarts. */}
        <Text onLongPress={() => setDiagOpen(true)} style={[styles.h1, { color: theme.text }]} accessibilityRole="header">Settings</Text>

        {/* Design spec v5, screen 10: profile, then grouped sections. */}
        <Card padding={16} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: theme.accentBg, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 18, color: theme.accent }}>{initials(user?.name)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 17, color: theme.text }}>{user?.name}</Text>
            <Text numberOfLines={1} style={{ fontFamily: fonts.regular, fontSize: 15, color: theme.muted }}>{user?.email}</Text>
          </View>
        </Card>

        <Group title="Account">
          <Row icon="card" label="Subscription & credits" onPress={() => navigation.navigate('Billing')} last={!cognitoConfigured()} />
          {cognitoConfigured() ? <Row icon="lock" label="Change password" onPress={() => navigation.navigate('ChangePassword')} last /> : null}
        </Group>

        <Group title="Preferences">
          <Row icon="eye" label="Appearance" value={mode === 'light' ? 'Light' : 'Stage'} onPress={toggle} />
          <Row icon="phone" label="Recording storage" onPress={() => navigation.navigate('DeviceRecordings')} last />
        </Group>

        <Group title="Help & support">
          <Row icon="help" label="How it works" onPress={onboarding.reopen} />
          {feedbackOn ? <Row icon="star" label="Send feedback" onPress={() => navigation.navigate('Feedback', { source: 'manual' })} /> : null}
          <Row icon="message" label="Contact support" onPress={() => navigation.navigate('Contact')} last />
        </Group>

        {/* The documents accepted at signup stay readable afterwards — both
            stores expect them reachable from inside the app. */}
        <Group title="Privacy & terms">
          {LEGAL_DOCUMENTS.map((d, i) => (
            <Row key={d.id} icon="doc" label={d.title} onPress={() => navigation.navigate('Legal', { docId: d.id })} last={i === LEGAL_DOCUMENTS.length - 1} />
          ))}
        </Group>

        <Group>
          <Row icon="logout" label="Sign Out" danger onPress={() => void doSignOut()} />
          {/* Apple 5.1.1(v): account deletion in-app. */}
          <Row icon="trash" label="Delete account" danger onPress={() => { setTyped(''); setDeleteOpen(true); }} last />
        </Group>
      </ScrollView>
      <DiagSheet open={diagOpen} onClose={() => setDiagOpen(false)} />

      <Modal visible={deleteOpen} transparent animationType="fade" onRequestClose={() => setDeleteOpen(false)}>
        <View style={styles.backdrop}>
          <View style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={{ fontFamily: fonts.heavy, fontSize: 18, color: theme.text }}>Delete your account?</Text>
            <Text style={[styles.body, { color: theme.muted, marginTop: 6 }]}>
              This action is permanent and cannot be undone. Your profile is anonymised and you'll be signed out immediately. Type{' '}
              <Text style={{ fontFamily: fonts.bold, color: theme.text }}>{DELETE_WORD}</Text> below to confirm.
            </Text>
            <TextInput
              value={typed}
              onChangeText={setTyped}
              placeholder={DELETE_WORD}
              placeholderTextColor={theme.muted}
              autoCapitalize="characters"
              autoCorrect={false}
              accessibilityLabel="Type DELETE to confirm"
              style={[styles.confirmInput, { borderColor: theme.border, color: theme.text }]}
            />
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 16 }}>
              <OutlineButton small label="Cancel" onPress={() => setDeleteOpen(false)} />
              <TouchableOpacity activeOpacity={PRESS_OPACITY}
                onPress={() => void deleteAccount()}
                disabled={typed !== DELETE_WORD || deleting}
                accessibilityRole="button"
                style={[styles.dangerBtn, { backgroundColor: theme.destructive, opacity: typed !== DELETE_WORD || deleting ? 0.5 : 1 }]}
              >
                <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: '#fff' }}>{deleting ? 'Deleting…' : 'Delete Account'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <Onboarding open={onboarding.open} onClose={onboarding.dismiss} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  h1: { fontFamily: fonts.bold, fontSize: 34, letterSpacing: -0.6 },
  body: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 19 },
  groupLabel: { fontFamily: fonts.regular, fontSize: 15, paddingHorizontal: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, minHeight: 52 },
  rowLabel: { fontFamily: fonts.regular, fontSize: 17 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  dialog: { width: '100%', maxWidth: 420, borderRadius: radii.card, borderWidth: 1, padding: 20 },
  confirmInput: { borderWidth: 1, borderRadius: radii.field, paddingHorizontal: 12, minHeight: 44, fontFamily: fonts.semibold, fontSize: 15, marginTop: 14 },
  dangerBtn: { ...controlPill },
});
