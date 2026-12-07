import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Modal, TextInput, Linking, Platform } from 'react-native';
import Icon from '../components/Icon';
import { CommonActions, useFocusEffect, type CompositeScreenProps } from '@react-navigation/native';
import { useBottomTabBarHeight, type BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen, { SCREEN_EDGES_TABS } from '../components/Screen';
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
import { fonts, radii, PRESS_OPACITY, controlPill, material, md, typo } from '../theme';
import { ListRow, Tile } from '../components/Bits';
import { showMenu } from '../lib/menu';
import { listRecordings } from '../lib/recordings';
import type { RootStackParamList, TabParamList } from '../types';

type Props = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'Settings'>,
  NativeStackScreenProps<RootStackParamList>
>;

const DELETE_WORD = 'DELETE';
const initials = (name?: string) =>
  (name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || 'U';

// Android (Material review, 10): divided ListItems without leading icons,
// under primary-coloured section labels.
function Row({ label, value, onPress, danger }: { label: string; value?: string; onPress: () => void; danger?: boolean }) {
  const { theme } = useTheme();
  return <ListRow title={label} value={value} trailing={danger ? undefined : 'chevron'} titleColor={danger ? theme.destructive : undefined} divider={!danger} onPress={onPress} accessibilityLabel={value ? `${label}, ${value}` : label} />;
}

function Group({ title, footer, children }: { title?: string; footer?: string; children: React.ReactNode }) {
  const { theme } = useTheme();
  return (
    <View>
      {title ? <Text style={[md.label, { color: theme.accent, marginBottom: 4 }]} accessibilityRole="header">{title}</Text> : null}
      {children}
      {footer ? <Text style={[md.body, { color: theme.muted, marginTop: 12 }]}>{footer}</Text> : null}
    </View>
  );
}

// What the system's own page for Reherza offers, so the row promises no
// switch that isn't there. Each permission is still first asked for by the
// feature that needs it (lib/permissions); this only opens Settings.
const PERMISSIONS_FOOTER = Platform.OS === 'ios'
  ? "Manage permissions opens Reherza's page in the Settings app, where you can change access to the microphone, camera, speech recognition and Photos. Each one is listed there only after Reherza has asked for it. If you turn one off, iOS closes Reherza and it starts afresh when you come back."
  : "Manage permissions opens Reherza's App info page. Tap Permissions there to allow or deny the microphone and camera. Speech recognition uses the microphone permission, so it has no switch of its own. If you turn one off, Android closes Reherza and it starts afresh when you come back.";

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
  const [stored, setStored] = useState<number | null>(null);

  useFocusEffect(
    useCallback(() => {
      Feedback.eligibility().then((e) => setFeedbackOn(e.enabled)).catch(() => setFeedbackOn(false));
      // The recordings' size, beside Recording storage.
      void listRecordings().then((r) => setStored(r.reduce((n, x) => n + x.bytes, 0))).catch(() => {});
    }, [])
  );

  const storage = stored == null ? undefined : `${Math.max(0, stored / 1e6).toFixed(1)} MB`;
  const openPermissions = () => void Linking.openSettings().catch(() => {});
  const askDelete = () => { setTyped(''); setDeleteOpen(true); };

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
      {/* The title stays put while the settings scroll. Long-press: the app's
          diagnostics log (for testers), kept across restarts. */}
      <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8 }}>
        <Text onLongPress={() => setDiagOpen(true)} style={[typo.largeTitle, { color: theme.text, paddingTop: material ? 14 : 0 }]} accessibilityRole="header">Settings</Text>
      </View>
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: tabBarHeight + 24, gap: 20 }}
      >

        {/* The profile on the neutral surface with a tonal avatar, then the
            grouped settings. */}
        <View style={[styles.profile, { backgroundColor: theme.surfaceAlt, gap: material ? 16 : 12 }]}>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: theme.accentSurface, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ ...(material ? fonts.medium : fonts.semibold), fontSize: material ? 16 : 17, color: theme.accent }}>{initials(user?.name)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={[material ? md.section : typo.rowTitle, { color: theme.text }]}>{user?.name}</Text>
            <Text numberOfLines={1} style={[material ? md.body : typo.small, { color: theme.muted }]}>{user?.email}</Text>
          </View>
        </View>

        {material ? (
          <>
            <Group title="Account">
              <Row label="Subscription & credits" onPress={() => navigation.navigate('Billing')} />
              {cognitoConfigured() ? <Row label="Change password" onPress={() => navigation.navigate('ChangePassword')} /> : null}
            </Group>

            <Group title="Preferences" footer={PERMISSIONS_FOOTER}>
              <Row label="Appearance" value={mode === 'light' ? 'Light' : 'Stage'} onPress={toggle} />
              <Row label="Recording storage" value={storage} onPress={() => navigation.navigate('DeviceRecordings')} />
              <Row label="Manage permissions" onPress={openPermissions} />
            </Group>

            <Group title="Help & support">
              <Row label="How it works" onPress={onboarding.reopen} />
              {feedbackOn ? <Row label="Send feedback" onPress={() => navigation.navigate('Feedback', { source: 'manual' })} /> : null}
              <Row label="Contact support" onPress={() => navigation.navigate('Contact')} />
            </Group>

            {/* The documents accepted at signup stay readable afterwards — both
                stores expect them reachable from inside the app. */}
            <Group title="Privacy & terms">
              {LEGAL_DOCUMENTS.map((d) => <Row key={d.id} label={d.title} onPress={() => navigation.navigate('Legal', { docId: d.id })} />)}
            </Group>

            <Group>
              <Row label="Sign out" danger onPress={() => void doSignOut()} />
              {/* Apple 5.1.1(v): account deletion in-app. */}
              <Row label="Delete account" danger onPress={askDelete} />
            </Group>
          </>
        ) : (
          // iOS (design review v7, 10): Subscription and Support as tiles, then
          // flat rows grouped as account and preferences, then help and legal.
          <>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: -8 }}>
              <Tile icon="doc" label="Subscription" onPress={() => navigation.navigate('Billing')} />
              <Tile icon="library" label="Support" onPress={() => navigation.navigate('Contact')} />
            </View>
            <View>
              {cognitoConfigured() ? <ListRow title="Change password" trailing="chevron" onPress={() => navigation.navigate('ChangePassword')} /> : null}
              <ListRow title="Appearance" value={mode === 'light' ? 'Light' : 'Stage'} onPress={toggle} accessibilityLabel={`Appearance, ${mode === 'light' ? 'Light' : 'Stage'}`} />
              <ListRow title="Recording storage" value={storage} onPress={() => navigation.navigate('DeviceRecordings')} accessibilityLabel={storage ? `Recording storage, ${storage}` : 'Recording storage'} />
              <ListRow title="Manage permissions" trailing="chevron" onPress={openPermissions} />
              <Text style={[typo.small, { color: theme.muted, marginTop: 8 }]}>{PERMISSIONS_FOOTER}</Text>
            </View>
            <View>
              <ListRow title="How it works" trailing="chevron" onPress={onboarding.reopen} />
              {feedbackOn ? <ListRow title="Send feedback" trailing="chevron" onPress={() => navigation.navigate('Feedback', { source: 'manual' })} /> : null}
              {/* The documents accepted at signup stay readable afterwards — both
                  stores expect them reachable from inside the app. */}
              <ListRow title="Privacy & terms" trailing="chevron"
                onPress={() => showMenu(LEGAL_DOCUMENTS.map((d) => ({ label: d.title, onPress: () => navigation.navigate('Legal', { docId: d.id }) })), 'Privacy & terms')} />
            </View>
            <View>
              <ListRow title="Sign Out" titleColor={theme.destructive} titleBold divider={false} onPress={() => void doSignOut()} />
              {/* Apple 5.1.1(v): account deletion in-app. */}
              <ListRow title="Delete account" titleColor={theme.destructive} divider={false} onPress={askDelete} />
            </View>
          </>
        )}
      </ScrollView>
      <DiagSheet open={diagOpen} onClose={() => setDiagOpen(false)} />

      <Modal visible={deleteOpen} transparent animationType="fade" onRequestClose={() => setDeleteOpen(false)}>
        <View style={styles.backdrop}>
          <View style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={{ ...fonts.heavy, fontSize: 18, color: theme.text }}>Delete your account?</Text>
            <Text style={[styles.body, { color: theme.muted, marginTop: 6 }]}>
              This action is permanent and cannot be undone. Your profile is anonymised and you'll be signed out immediately. Type{' '}
              <Text style={{ ...fonts.bold, color: theme.text }}>{DELETE_WORD}</Text> below to confirm.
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
                <Text style={{ ...fonts.bold, fontSize: 13, color: '#fff' }}>{deleting ? 'Deleting…' : 'Delete Account'}</Text>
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
  profile: { flexDirection: 'row', alignItems: 'center', borderRadius: radii.card, padding: 16 },
  body: { ...fonts.regular, fontSize: 13, lineHeight: 19 },
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', alignItems: 'center', justifyContent: 'center', padding: 20 },
  dialog: { width: '100%', maxWidth: 420, borderRadius: radii.card, borderWidth: 1, padding: 20 },
  confirmInput: { borderWidth: 1, borderRadius: radii.field, paddingHorizontal: 12, minHeight: 44, ...fonts.semibold, fontSize: 15, marginTop: 14 },
  dangerBtn: { ...controlPill },
});
