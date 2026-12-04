import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, ActivityIndicator, Alert, TextInput } from 'react-native';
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
import { MoreButton } from '../components/Bits';
import AccountMenu from '../components/AccountMenu';
import { useTheme } from '../ThemeContext';
import { Dashboard, Feedback, Projects, Usage } from '../api';
import { formatScriptTitle, isAllowanceFailure, nameCase, spokenDialogueCount } from '../lib/format';
import { showMenu } from '../lib/menu';
import { useOffline } from '../lib/offline';
import { syncScenes } from '../lib/sceneSync';
import { fonts, radii, palette, PRESS_OPACITY } from '../theme';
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
  return (
    <Screen padded={false} edges={SCREEN_EDGES_TABS}>
      <View style={styles.topbar}>
        <AccountMenu />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: tabBarHeight + 24, gap: 16 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} tintColor={theme.accent} />}
      >
        <Text style={[styles.title, { color: theme.text }]} accessibilityRole="header">My Scripts</Text>

        <GradientButton icon="plus" label="New Script" disabled={newScriptDisabled} onPress={newScript} />

        {offline ? (
          <Card style={{ borderLeftWidth: 3, borderLeftColor: theme.warningFill }}>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: theme.text }}>You're offline</Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: theme.muted, marginTop: 4 }}>
              Your scenes are saved on this phone, so you can keep rehearsing. Partners play their saved voices from scenes you've rehearsed online. Runs recorded offline stay on this phone and aren't analyzed.
            </Text>
          </Card>
        ) : null}

        <UsageMeter usage={usage} />

        {error ? (
          <Card>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: theme.destructive }}>{error}</Text>
            <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={load} style={{ marginTop: 4, minHeight: 44, justifyContent: 'center' }} accessibilityRole="button">
              <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: theme.accent }}>Try again</Text>
            </TouchableOpacity>
          </Card>
        ) : null}

        {stats && list.length > 0 ? (
          <Card padding={0} style={styles.stats}>
            {[
              { label: 'Scripts', value: list.length },
              { label: 'Sessions', value: stats.totalSessions },
              { label: 'Lines rehearsed', value: stats.totalLinesRehearsed },
            ].map((st, i) => (
              <View key={st.label} accessible accessibilityLabel={`${st.value} ${st.label}`} style={[styles.stat, i > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: theme.divider }]}>
                <Text style={[styles.statValue, { color: theme.text }]} numberOfLines={1} adjustsFontSizeToFit>{st.value.toLocaleString()}</Text>
                <Text style={{ fontFamily: fonts.regular, fontSize: 13, color: theme.muted }} numberOfLines={1}>{st.label}</Text>
              </View>
            ))}
          </Card>
        ) : null}

        {projects === null ? (
          <ActivityIndicator color={theme.accent} style={{ paddingVertical: 24 }} />
        ) : list.length === 0 ? (
          <Card padding={24} style={{ alignItems: 'center' }}>
            <View style={[styles.emptyIcon, { backgroundColor: theme.accentBg }]}>
              <Icon name="library" size={26} color={theme.accent} />
            </View>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 20, color: theme.text, marginBottom: 6 }}>Your studio is empty</Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, color: theme.muted, textAlign: 'center', marginBottom: 18 }}>
              Upload a script, choose your character, and start rehearsing with your scene partner.
            </Text>
            <View style={{ gap: 10, alignSelf: 'stretch' }}>
              <GradientButton label="Browse the Reherza Library" onPress={() => navigation.navigate('Main', { screen: 'Library' })} />
              <OutlineButton label="Upload your own script" onPress={newScript} />
            </View>
            <View style={{ alignSelf: 'stretch', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.divider, marginTop: 20, paddingTop: 18 }}>
              <Text style={{ fontFamily: fonts.regular, fontSize: 13, color: theme.muted, marginBottom: 10, textAlign: 'center' }}>Format your script like this:</Text>
              <View style={{ backgroundColor: theme.surfaceAlt, borderRadius: 10, padding: 12, gap: 3 }}>
                {[['MAYA', "I thought you weren't coming."], ['LEO', "I almost didn't."], ['MAYA', 'Then why are you here?']].map(([who, line], i) => (
                  <Text key={i} style={{ fontFamily: fonts.medium, fontSize: 13, color: theme.text }}>
                    <Text style={{ fontFamily: fonts.bold, color: theme.accent }}>{who}:</Text> {line}
                  </Text>
                ))}
              </View>
            </View>
          </Card>
        ) : (
          <>
            {needsAttention.length ? (
              <Card padding={16} style={{ borderLeftWidth: 3, borderLeftColor: theme.warningFill }}>
                <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: theme.warning, marginBottom: 2 }}>
                  {needsAttention.length} script{needsAttention.length === 1 ? ' needs' : 's need'} your attention
                </Text>
                {shownAttention.map((p, i) => {
                  const limitStopped = isAllowanceFailure(p.parseErrorCode);
                  const canReprocess = limitStopped && creditsAvailable;
                  return (
                    <View key={p.id} style={[{ paddingVertical: 12, gap: 10 }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.divider }]}>
                      <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => navigation.navigate('ScriptDetail', { id: p.id })} accessibilityRole="link">
                        <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 17, color: theme.text }}>{formatScriptTitle(p.title)}</Text>
                        <Text style={{ fontFamily: fonts.regular, fontSize: 13, color: theme.muted }}>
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
                    <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: theme.accent }}>Show {needsAttention.length - shownAttention.length} more</Text>
                  </TouchableOpacity>
                ) : null}
              </Card>
            ) : null}

            {grid.length ? (
              <View style={{ gap: 10 }}>
                <View style={styles.sectionRow}>
                  <Text style={[styles.section, { color: theme.text }]} accessibilityRole="header">Recent scripts</Text>
                  <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => { setSearching((v) => !v); setQuery(''); }} accessibilityRole="button" accessibilityLabel={searching ? 'Close search' : 'Search scripts'} style={styles.icon44}>
                    <Icon name={searching ? 'close' : 'search'} size={20} color={theme.accent} />
                  </TouchableOpacity>
                </View>
                {searching ? (
                  <TextInput
                    autoFocus
                    value={query}
                    onChangeText={setQuery}
                    placeholder="Search scripts"
                    placeholderTextColor={theme.muted}
                    returnKeyType="search"
                    clearButtonMode="while-editing"
                    accessibilityLabel="Search scripts"
                    style={[styles.search, { backgroundColor: theme.key === 'stage' ? theme.surfaceAlt : palette.slate200, color: theme.text }]}
                  />
                ) : null}
                <Card padding={0}>
                  {shown.map((p, i) => {
                    const processing = p.parseStatus === 'processing';
                    const roles = p.selectedCharacters?.length ? p.selectedCharacters : p.selectedCharacter ? [p.selectedCharacter] : [];
                    const title = formatScriptTitle(p.title);
                    const chars = (p.speakers || []).length;
                    const meta = [roles.map(nameCase).join(' & ') || 'Choose your role', `${chars} character${chars === 1 ? '' : 's'}`, `${spokenDialogueCount(p.parsedLines)} lines`].join(' · ');
                    return (
                      <View key={p.id} style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.divider }]}>
                        <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => navigation.navigate('ScriptDetail', { id: p.id })} accessibilityRole="button" accessibilityLabel={title} style={{ flex: 1, paddingVertical: 12 }}>
                          <Text numberOfLines={1} style={[styles.rowTitle, { color: theme.text }]}>{title}</Text>
                          {processing ? (
                            <>
                              <Text style={[styles.rowMeta, { color: theme.warning }]}>Processing…</Text>
                              <View style={{ marginTop: 6 }}><MiniParseProgress startedAt={p.parseStartedAt} /></View>
                            </>
                          ) : (
                            <Text numberOfLines={2} style={[styles.rowMeta, { color: theme.muted }]}>{meta}</Text>
                          )}
                        </TouchableOpacity>
                        {!processing && (p.sessionCount ?? 0) > 0 ? (
                          <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => navigation.navigate('HistoryScript', { id: p.id })} accessibilityRole="link" style={styles.sessions}>
                            <Text style={{ fontFamily: fonts.regular, fontSize: 15, color: theme.accent }}>{p.sessionCount} session{p.sessionCount !== 1 ? 's' : ''}</Text>
                          </TouchableOpacity>
                        ) : null}
                        <MoreButton label={`Actions for ${title}`} onPress={() => rowMenu(p)} />
                      </View>
                    );
                  })}
                  {q && !shown.length ? (
                    <Text style={{ fontFamily: fonts.regular, fontSize: 15, color: theme.muted, padding: 16 }}>No scripts match “{query.trim()}”.</Text>
                  ) : null}
                </Card>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      <Onboarding open={onboarding.open} onClose={onboarding.dismiss} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  topbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', paddingHorizontal: 12, minHeight: 44 },
  title: { fontFamily: fonts.bold, fontSize: 34, letterSpacing: -0.6 },
  stats: { flexDirection: 'row', paddingVertical: 14 },
  stat: { flex: 1, alignItems: 'center', paddingHorizontal: 6, gap: 2 },
  statValue: { fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  section: { fontFamily: fonts.semibold, fontSize: 20 },
  search: { minHeight: 40, borderRadius: 10, paddingHorizontal: 12, fontFamily: fonts.regular, fontSize: 17 },
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 4, gap: 4 },
  rowTitle: { fontFamily: fonts.semibold, fontSize: 17 },
  rowMeta: { fontFamily: fonts.regular, fontSize: 15, marginTop: 2 },
  sessions: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 4 },
  icon44: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  emptyIcon: { width: 64, height: 64, borderRadius: radii.cardSm, alignItems: 'center', justifyContent: 'center', marginBottom: 18 },
});
