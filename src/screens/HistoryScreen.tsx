import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, RefreshControl } from 'react-native';
import { useFocusEffect, type CompositeScreenProps } from '@react-navigation/native';
import { useBottomTabBarHeight, type BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen, { SCREEN_EDGES_TABS } from '../components/Screen';
import Card from '../components/Card';
import GradientButton from '../components/GradientButton';
import { useTheme } from '../ThemeContext';
import { History } from '../api';
import SegmentedControl from '../components/SegmentedControl';
import Icon from '../components/Icon';
import { ListRow, RIPPLE, SearchField, SectionTitle } from '../components/Bits';
import { formatScriptTitle } from '../lib/format';
import { useOffline } from '../lib/offline';
import { listRecordings } from '../lib/recordings';
import { fonts, PRESS_OPACITY, material, md, mdShape, typo } from '../theme';
import type { HistoryResponse, RootStackParamList, TabParamList } from '../types';

type Props = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'History'>,
  NativeStackScreenProps<RootStackParamList>
>;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function countLabel(rehearsals: number, selftapes: number): string {
  const parts: string[] = [];
  if (rehearsals > 0) parts.push(plural(rehearsals, 'rehearsal'));
  if (selftapes > 0) parts.push(plural(selftapes, 'self-tape'));
  return parts.join(' · ');
}

type Filter = 'all' | 'rehearsals' | 'selftapes';
const FILTERS: Array<{ value: Filter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'rehearsals', label: 'Rehearsals' },
  { value: 'selftapes', label: 'Self-tapes' },
];

// Every script the user has recorded against (Android: Material review; iOS: design review v7, screen 06).
export default function HistoryScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const tabBarHeight = useBottomTabBarHeight();
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [onPhone, setOnPhone] = useState<number | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const offline = useOffline();

  const load = useCallback(
    () =>
      History.list()
        .then((d) => { setData(d); setFailed(false); })
        .catch(() => setFailed(true)),
    []
  );
  useFocusEffect(useCallback(() => { void load(); void listRecordings().then((r) => setOnPhone(r.length)); }, [load]));

  const q = query.trim().toLowerCase();
  const shown = (data?.scripts ?? []).filter(
    (s) =>
      (filter === 'all' || (filter === 'rehearsals' ? s.rehearsalCount > 0 : s.selftapeCount > 0)) &&
      (!q || formatScriptTitle(s.title).toLowerCase().includes(q))
  );
  const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  return (
    <Screen padded={false} edges={SCREEN_EDGES_TABS}>
      {/* The title and search stay put while the list scrolls. */}
      <View style={styles.fixedHead}>
        <View style={material && { paddingTop: 14 }}>
          <Text style={[typo.largeTitle, { color: theme.text }]} accessibilityRole="header">History</Text>
          <Text style={[typo.body, { marginTop: material ? 8 : 2, color: theme.muted, fontVariant: ['tabular-nums'] }]}>
            {plural(data?.totalRehearsals ?? 0, 'rehearsal')} · {plural(data?.totalSelftapes ?? 0, 'self-tape')}
          </Text>
        </View>
        <SearchField value={query} onChangeText={setQuery} placeholder="Search history" />
      </View>
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: tabBarHeight + 24, gap: 16 }}
        refreshControl={<RefreshControl refreshing={refreshing} tintColor={theme.accent} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      >

        {/* What's kept on the phone: always there, online or not. Android: a
            tonal (primaryContainer) card; iOS: the neutral surface. */}
        <Pressable onPress={() => navigation.navigate('DeviceRecordings')} android_ripple={RIPPLE} accessibilityRole="button"
          style={({ pressed }) => [styles.row, styles.mdDevice, { backgroundColor: material ? theme.accentSurface : theme.surfaceAlt }, !material && pressed && { opacity: PRESS_OPACITY }]}>
          {material ? null : <Icon name="doc" size={22} color={theme.accent} />}
          <View style={{ flex: 1 }}>
            <Text style={[typo.rowTitle, { color: theme.text }]}>On this device</Text>
            <Text style={[material ? md.body : typo.small, { color: theme.muted }]}>
              {onPhone ? `${onPhone} offline ${onPhone === 1 ? 'recording' : 'recordings'}` : 'Playable offline'}
            </Text>
          </View>
          <Icon name="forward" size={material ? 24 : 16} color={theme.text} />
        </Pressable>

        <SegmentedControl options={FILTERS} value={filter} onChange={setFilter} />

        {/* A failed request must never read as "nothing recorded yet". */}
        {failed && !data ? (
          <Card style={{ alignItems: 'center' }} padding={24}>
            <Text style={[styles.h3, { color: theme.text }]}>{offline ? "You're offline" : "Couldn't load your history"}</Text>
            <Text style={[styles.body, { color: theme.muted }]}>
              {offline ? 'Your account history loads when you’re back online. Everything recorded on this phone is under On this device.' : 'Your recordings are safe — we just couldn\'t fetch the list. Please try again.'}
            </Text>
            <GradientButton small label="Try again" onPress={() => void load()} style={{ marginTop: 14 }} />
          </Card>
        ) : !data ? (
          <ActivityIndicator color={theme.accent} style={{ paddingVertical: 24 }} />
        ) : data.scripts.length === 0 ? (
          <Card style={{ alignItems: 'center' }} padding={24}>
            <Text style={[styles.h3, { color: theme.text }]}>Nothing recorded yet</Text>
            <Text style={[styles.body, { color: theme.muted }]}>Rehearsals you save and self-tapes you record will appear here, grouped by script.</Text>
            <GradientButton small label="Go to my scripts" onPress={() => navigation.navigate('Main', { screen: 'Home' })} style={{ marginTop: 14 }} />
          </Card>
        ) : (
          <View>
            <SectionTitle title="Recent scripts" />
            {shown.length === 0 ? (
              <Text style={[typo.body, { color: theme.muted, paddingVertical: 16 }]}>
                {q ? `No scripts match “${query.trim()}”.` : filter === 'rehearsals' ? 'No rehearsals yet.' : 'No self-tapes yet.'}
              </Text>
            ) : shown.map((s) => {
              const title = formatScriptTitle(s.title);
              const counts = filter === 'rehearsals' ? plural(s.rehearsalCount, 'rehearsal') : filter === 'selftapes' ? plural(s.selftapeCount, 'self-tape') : countLabel(s.rehearsalCount, s.selftapeCount);
              return (
                <ListRow key={s.projectId} title={title} subtitle={`${counts} · ${day(s.lastActivityAt)}`} trailing="chevron" accessibilityLabel={`${title}, ${counts}`}
                  leading={material ? undefined : <Icon name="doc" size={22} color={theme.accent} />}
                  onPress={() => navigation.navigate('HistoryScript', { id: s.projectId })} />
              );
            })}
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  h3: { ...fonts.semibold, fontSize: 17, textAlign: 'center' },
  body: { ...fonts.regular, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  fixedHead: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 8, gap: 16 },
  mdDevice: { borderRadius: mdShape.card, paddingHorizontal: 16, paddingVertical: 14, gap: 16, overflow: 'hidden' },
});
