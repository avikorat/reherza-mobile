import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Pressable, RefreshControl, ActivityIndicator, Alert, TextInput } from 'react-native';
import Icon from '../components/Icon';
import { useFocusEffect, type CompositeScreenProps } from '@react-navigation/native';
import { useBottomTabBarHeight, type BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen, { SCREEN_EDGES_TABS } from '../components/Screen';
import Card from '../components/Card';
import GradientButton from '../components/GradientButton';
import OutlineButton from '../components/OutlineButton';
import UsageMeter from '../components/UsageMeter';
import Onboarding, { useOnboarding } from '../components/Onboarding';
import { MiniParseProgress } from '../components/ParseProgress';
import { useToast } from '../components/Toast';
import { IconButton, IconTile, ListRow, MoreButton, RIPPLE, SearchField, SectionTitle, Tile } from '../components/Bits';
import AccountMenu from '../components/AccountMenu';
import { useTheme } from '../ThemeContext';
import { Dashboard, Feedback, Projects, Usage } from '../api';
import { formatScriptTitle, isAllowanceFailure, nameCase, spokenDialogueCount } from '../lib/format';
import { showMenu } from '../lib/menu';
import { useOffline } from '../lib/offline';
import { syncScenes } from '../lib/sceneSync';
import { fonts, radii, palette, PRESS_OPACITY, material, md, mdShape, typo } from '../theme';
import type { IconName } from '../components/icons';
import type { Project, RootStackParamList, TabParamList, UsageInfo } from '../types';

type Props = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'Home'>,
  NativeStackScreenProps<RootStackParamList>
>;

// The feedback prompt is asked at most once per app launch; the server decides
// whether it is due at all (and stops asking once answered or dismissed).
let feedbackAsked = false;

// The web's /dashboard, top to bottom: title and actions, usage meter, stats,
// the needs-attention band for failed imports, the script cards, and the
// empty state with the script-format example.
export default function HomeScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const tabBarHeight = useBottomTabBarHeight();
  const toast = useToast();
  const onboarding = useOnboarding();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const [stats, setStats] = useState<{ totalProjects: number; totalSessions: number; totalLinesRehearsed: number } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [showAllAttention, setShowAllAttention] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const offline = useOffline();

  const load = useCallback(async () => {
    try {
      setError(null);
      const [p, u] = await Promise.all([Projects.list(), Usage.me().catch(() => null)]);
      setProjects(p);
      setUsage(u);
      // Saves each script on the phone for offline use (no requests of its own).
      void syncScenes(p);
      Dashboard.summary().then(setStats).catch(() => {});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load your scripts.');
      setProjects((prev) => prev ?? []);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      if (!feedbackAsked) {
        Feedback.eligibility()
          .then((e) => {
            if (!e.enabled || !e.shouldPrompt || feedbackAsked) return;
            feedbackAsked = true;
            Alert.alert('Got a minute?', 'Tell us how rehearsing with Reherza is going. It takes about a minute.', [
              { text: 'Not now', style: 'cancel', onPress: () => void Feedback.dismiss() },
              { text: 'Give feedback', onPress: () => navigation.navigate('Feedback', { source: 'prompt' }) },
            ]);
          })
          .catch(() => {});
      }
    }, [load])
  );

  // Poll while anything is still parsing, as the web does (4 s).
  const anyProcessing = (projects || []).some((p) => p.parseStatus === 'processing');
  useEffect(() => {
    if (!anyProcessing) return;
    const id = setInterval(() => { Projects.list().then(setProjects).catch(() => {}); }, 4000);
    return () => clearInterval(id);
  }, [anyProcessing]);

  const overLimit = !!usage?.exceeded;
  const newScriptDisabled = !usage || overLimit;
  const creditsAvailable = !!usage && !usage.exceeded;
  const list = projects || [];
  const needsAttention = list.filter((p) => p.parseStatus === 'failed');
  const grid = list.filter((p) => p.parseStatus !== 'failed');

  const remove = (p: Project) =>
    Alert.alert(`Delete "${formatScriptTitle(p.title)}"?`, undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await Projects.remove(p.id);
            toast({ title: 'Script deleted' });
            void load();
          } catch (e) {
            toast({ title: e instanceof Error ? e.message : "Couldn't delete that script.", variant: 'destructive' });
          }
        },
      },
    ]);

  const retry = async (id: string) => {
    setRetrying(true);
    try {
      await Projects.reprocess(id);
      toast({ title: "Reprocessing… we'll parse it again in the background." });
      void load();
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : "Couldn't start reprocessing. Please try again.", variant: 'destructive' });
      Usage.me().then(setUsage).catch(() => {});
    } finally {
      setRetrying(false);
    }
  };

  const newScript = () =>
    newScriptDisabled
      ? toast({ title: offline ? 'Adding a script needs a connection' : overLimit ? 'You are out of credits for this month' : 'Checking your credits…' })
      : navigation.navigate('NewScript');

  const shownAttention = showAllAttention ? needsAttention : needsAttention.slice(0, 3);
  const q = query.trim().toLowerCase();
  const shown = q ? grid.filter((p) => formatScriptTitle(p.title).toLowerCase().includes(q)) : grid;

  const rowMenu = (p: Project) =>
    showMenu([
      { label: 'View history', onPress: () => navigation.navigate('HistoryScript', { id: p.id }) },
      { label: 'Delete script', destructive: true, onPress: () => remove(p) },
    ], formatScriptTitle(p.title));

  // Design spec v5, screen 02: title, New Script, credits, the three totals in
  // columns, then the scripts as one grouped list with a menu on each row.
  // Android (Material review, 02): the title beside the avatar, two tonal
  // shortcuts, the credits container, the totals in columns, divided rows.
  return (
    <Screen padded={false} edges={SCREEN_EDGES_TABS}>
      {/* The title stays put while the page scrolls, and "Recent scripts" with
          its search pins under it once the list reaches the top. */}
      <View style={styles.fixedHead}>
        <View style={styles.mdTitleRow}>
          <Text style={[typo.largeTitle, { flex: 1, color: theme.text }]} accessibilityRole="header">My Scripts</Text>
          <AccountMenu />
        </View>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: tabBarHeight + 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} tintColor={theme.accent} />}
        stickyHeaderIndices={grid.length ? [1] : undefined}
      >
        <View style={{ gap: 16, paddingBottom: 16 }}>
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <Tile tint icon={material ? 'plus' : 'doc'} label="New script" onPress={newScript} />
            <Tile tint={material} icon="library" label="Explore library" onPress={() => navigation.navigate('Main', { screen: 'Library' })} />
          </View>

          {offline ? (
            <Card style={{ borderLeftWidth: 3, borderLeftColor: theme.warningFill }}>
              <Text style={{ ...fonts.semibold, fontSize: 15, color: theme.text }}>You're offline</Text>
              <Text style={{ ...fonts.regular, fontSize: 13, lineHeight: 19, color: theme.muted, marginTop: 4 }}>
                Your scenes are saved on this phone, so you can keep rehearsing. Partners play their saved voices from scenes you've rehearsed online. Runs recorded offline stay on this phone and aren't analyzed.
              </Text>
            </Card>
          ) : null}

          <UsageMeter usage={usage} />

          {error ? (
            <Card>
              <Text style={{ ...fonts.semibold, fontSize: 15, color: theme.destructive }}>{error}</Text>
              <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={load} style={{ marginTop: 4, minHeight: 44, justifyContent: 'center' }} accessibilityRole="button">
                <Text style={{ ...fonts.semibold, fontSize: 15, color: theme.accent }}>Try again</Text>
              </TouchableOpacity>
            </Card>
          ) : null}

          {stats && list.length > 0 ? (
            <View style={{ flexDirection: 'row', paddingVertical: 4 }}>
              {[
                { label: 'Scripts', value: list.length },
                { label: 'Sessions', value: stats.totalSessions },
                { label: 'Lines rehearsed', value: stats.totalLinesRehearsed },
              ].map((st) => (
                <View key={st.label} accessible accessibilityLabel={`${st.value} ${st.label}`} style={styles.stat}>
                  <Text style={[typo.titleLarge, { color: theme.text, fontVariant: ['tabular-nums'] }]} numberOfLines={1}>{st.value.toLocaleString()}</Text>
                  <Text style={[typo.small, { color: theme.muted }]} numberOfLines={1}>{st.label}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {projects === null ? (
            <ActivityIndicator color={theme.accent} style={{ paddingVertical: 24 }} />
          ) : list.length === 0 ? (
            <Card padding={24} style={{ alignItems: 'center' }}>
              <View style={[styles.emptyIcon, { backgroundColor: theme.accentBg }]}>
                <Icon name="library" size={26} color={theme.accent} />
              </View>
              <Text style={{ ...fonts.semibold, fontSize: 20, color: theme.text, marginBottom: 6 }}>Your studio is empty</Text>
              <Text style={{ ...fonts.regular, fontSize: 15, lineHeight: 21, color: theme.muted, textAlign: 'center', marginBottom: 18 }}>
                Upload a script, choose your character, and start rehearsing with your scene partner.
              </Text>
              <View style={{ gap: 10, alignSelf: 'stretch' }}>
                <GradientButton label="Browse the Reherza Library" onPress={() => navigation.navigate('Main', { screen: 'Library' })} />
                <OutlineButton label="Upload your own script" onPress={newScript} />
              </View>
              <View style={{ alignSelf: 'stretch', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.divider, marginTop: 20, paddingTop: 18 }}>
                <Text style={{ ...fonts.regular, fontSize: 13, color: theme.muted, marginBottom: 10, textAlign: 'center' }}>Format your script like this:</Text>
                <View style={{ backgroundColor: theme.surfaceAlt, borderRadius: 10, padding: 12, gap: 3 }}>
                  {[['MAYA', "I thought you weren't coming."], ['LEO', "I almost didn't."], ['MAYA', 'Then why are you here?']].map(([who, line], i) => (
                    <Text key={i} style={{ ...fonts.medium, fontSize: 13, color: theme.text }}>
                      <Text style={{ ...fonts.bold, color: theme.accent }}>{who}:</Text> {line}
                    </Text>
                  ))}
                </View>
              </View>
            </Card>
          ) : needsAttention.length ? (
            <Card padding={16} style={{ borderLeftWidth: 3, borderLeftColor: theme.warningFill }}>
              <Text style={{ ...fonts.semibold, fontSize: 13, color: theme.warning, marginBottom: 2 }}>
                {needsAttention.length} script{needsAttention.length === 1 ? ' needs' : 's need'} your attention
              </Text>
              {shownAttention.map((p, i) => {
                const limitStopped = isAllowanceFailure(p.parseErrorCode);
                const canReprocess = limitStopped && creditsAvailable;
                return (
                  <View key={p.id} style={[{ paddingVertical: 12, gap: 10 }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.divider }]}>
                    <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => navigation.navigate('ScriptDetail', { id: p.id })} accessibilityRole="link">
                      <Text numberOfLines={1} style={{ ...fonts.semibold, fontSize: 17, color: theme.text }}>{formatScriptTitle(p.title)}</Text>
                      <Text style={{ ...fonts.regular, fontSize: 13, color: theme.muted }}>
                        {limitStopped
                          ? canReprocess ? 'Parsing paused for credits — you have enough now' : 'Parsing paused — you ran out of credits'
                          : "We couldn't read this file — it may be scanned or image-only"}
                      </Text>
                    </TouchableOpacity>
                    {limitStopped && !canReprocess ? null : (
                      <View style={{ flexDirection: 'row', gap: 10 }}>
                        <GradientButton small label={retrying ? 'Starting…' : canReprocess ? 'Reprocess' : 'Try again'} disabled={retrying} onPress={() => void retry(p.id)} style={{ flex: 1 }} />
                        {!canReprocess ? <OutlineButton small flex label="Enter lines" onPress={() => navigation.navigate('ScriptEditor', { id: p.id })} /> : null}
                      </View>
                    )}
                  </View>
                );
              })}
              {needsAttention.length > shownAttention.length ? (
                <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => setShowAllAttention(true)} style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.divider, minHeight: 44, alignItems: 'center', justifyContent: 'center' }} accessibilityRole="button">
                  <Text style={{ ...fonts.semibold, fontSize: 15, color: theme.accent }}>Show {needsAttention.length - shownAttention.length} more</Text>
                </TouchableOpacity>
              ) : null}
            </Card>
          ) : null}
        </View>

        {grid.length ? (
          <View style={{ backgroundColor: theme.bg }}>
            <SectionTitle
              title="Recent scripts"
              right={<IconButton icon={searching ? 'close' : 'search'} label={searching ? 'Close search' : 'Search scripts'} onPress={() => { setSearching((v) => !v); setQuery(''); }} />}
              style={{ marginRight: -12 }}
            />
            {searching ? <View style={{ marginTop: 4, marginBottom: 8 }}><SearchField autoFocus value={query} onChangeText={setQuery} placeholder="Search scripts" /></View> : null}
          </View>
        ) : null}
        {grid.length ? (
          <View>
            {shown.map((p) => {
              const processing = p.parseStatus === 'processing';
              const roles = p.selectedCharacters?.length ? p.selectedCharacters : p.selectedCharacter ? [p.selectedCharacter] : [];
              const title = formatScriptTitle(p.title);
              const sessions = p.sessionCount ?? 0;
              const meta = [roles.map(nameCase).join(' & ') || 'Choose your role', `${spokenDialogueCount(p.parsedLines)} lines`, `${sessions} session${sessions === 1 ? '' : 's'}`].join(' · ');
              return (
                <ListRow
                  key={p.id}
                  title={title}
                  subtitle={processing ? (
                    <View style={{ gap: 6 }}>
                      <Text style={[material ? md.body : typo.small, { color: theme.warning }]}>Processing…</Text>
                      <MiniParseProgress startedAt={p.parseStartedAt} />
                    </View>
                  ) : meta}
                  onPress={() => navigation.navigate('ScriptDetail', { id: p.id })}
                  leading={material ? undefined : <IconTile />}
                  // The button reaches into the row's padding so its glyph
                  // lines up with the chevrons on other screens.
                  trailing={<View style={{ marginRight: -12 }}><MoreButton label={`Actions for ${title}`} color={theme.muted} onPress={() => rowMenu(p)} /></View>}
                />
              );
            })}
            {q && !shown.length ? (
              <Text style={[typo.body, { color: theme.muted, paddingVertical: 16 }]}>No scripts match “{query.trim()}”.</Text>
            ) : null}
          </View>
        ) : null}
      </ScrollView>

      <Onboarding open={onboarding.open} onClose={onboarding.dismiss} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  fixedHead: { paddingHorizontal: 20, paddingBottom: 8 },
  mdTitleRow: { flexDirection: 'row', alignItems: 'center', minHeight: 64, marginRight: -4 },
  stat: { flex: 1, alignItems: 'center', paddingHorizontal: 6, gap: 2 },
  emptyIcon: { width: 64, height: 64, borderRadius: radii.cardSm, alignItems: 'center', justifyContent: 'center', marginBottom: 18 },
});
