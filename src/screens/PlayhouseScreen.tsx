import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useFocusEffect, type CompositeScreenProps } from '@react-navigation/native';
import { useBottomTabBarHeight, type BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen, { SCREEN_EDGES_TABS } from '../components/Screen';
import Card from '../components/Card';
import PickerSheet from '../components/PickerSheet';
import Icon from '../components/Icon';
import { SearchField } from '../components/Bits';
import { useToast } from '../components/Toast';
import AccountMenu from '../components/AccountMenu';
import { useTheme } from '../ThemeContext';
import { DemoScenes } from '../api';
import { fonts, PRESS_OPACITY } from '../theme';
import type { DemoScene, RootStackParamList, TabParamList } from '../types';

type Props = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'Library'>,
  NativeStackScreenProps<RootStackParamList>
>;

// Same order as the web's filter row; any genre not listed follows.
const GENRE_ORDER = ['Drama', 'Comedy', 'Thriller', 'Romance', 'Sitcom', 'Action', 'Voice Acting', 'Audition Monologues', 'TV Scene', 'Film Scene'];

// The web's /playhouse ("Reherza Library"). Design spec v5, screen 11: search,
// one category picker, a grouped list where the whole row opens the scene.
export default function PlayhouseScreen({ navigation }: Props) {
  const { theme } = useTheme();
  const tabBarHeight = useBottomTabBarHeight();
  const toast = useToast();
  const [scenes, setScenes] = useState<DemoScene[] | null>(null);
  const [genre, setGenre] = useState('All');
  const [pending, setPending] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [picking, setPicking] = useState(false);

  useFocusEffect(useCallback(() => { DemoScenes.list().then(setScenes).catch(() => setScenes([])); }, []));

  const genres = useMemo(() => {
    const present = new Set((scenes ?? []).map((s) => s.genre).filter(Boolean) as string[]);
    return ['All', ...GENRE_ORDER.filter((g) => present.has(g)), ...[...present].filter((g) => !GENRE_ORDER.includes(g))];
  }, [scenes]);
  const q = query.trim().toLowerCase();
  const filtered = (scenes ?? []).filter(
    (s) => (genre === 'All' || s.genre === genre) && (!q || `${s.title} ${s.synopsis ?? ''}`.toLowerCase().includes(q))
  );

  const open = async (s: DemoScene) => {
    if (pending) return;
    setPending(s.slug);
    try {
      const project = await DemoScenes.instantiate(s.slug);
      navigation.navigate('ScriptDetail', { id: project.id });
    } catch {
      toast({ title: "Couldn't open that scene, try again", variant: 'destructive' });
    } finally {
      setPending(null);
    }
  };

  return (
    <Screen padded={false} edges={SCREEN_EDGES_TABS}>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: tabBarHeight + 24, gap: 16 }}>
        <View style={styles.row}>
          <Text style={[styles.h1, { color: theme.text, flex: 1 }]} accessibilityRole="header">Reherza Library</Text>
          <AccountMenu />
        </View>

        <SearchField value={query} onChangeText={setQuery} placeholder="Search scenes" />

        <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => setPicking(true)} disabled={!scenes} accessibilityRole="button" accessibilityLabel={`Category, ${genre}`}>
          <Card padding={0} style={[styles.row, { paddingHorizontal: 16, minHeight: 52 }]}>
            <Text style={{ flex: 1, fontFamily: fonts.regular, fontSize: 17, color: theme.text }}>Category</Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 17, color: theme.accent }}>{genre}</Text>
            <Icon name="down" size={14} color={theme.accent} />
          </Card>
        </TouchableOpacity>

        {!scenes ? (
          <ActivityIndicator color={theme.accent} style={{ paddingVertical: 24 }} />
        ) : (
          <View style={{ gap: 10 }}>
            <Text style={[styles.section, { color: theme.text }]} accessibilityRole="header">Scenes</Text>
            <Card padding={0}>
              {filtered.length === 0 ? (
                <Text style={{ fontFamily: fonts.regular, fontSize: 15, color: theme.muted, padding: 16 }}>
                  {q ? `No scenes match “${query.trim()}”.` : 'No scenes in this category yet.'}
                </Text>
              ) : filtered.map((s, i) => {
                const busy = pending === s.slug;
                const meta = [`${s.characterCount} character${s.characterCount === 1 ? '' : 's'}`, `${s.lineCount} lines`, s.estimatedDuration].filter(Boolean).join(' · ');
                return (
                  <TouchableOpacity
                    key={s.slug}
                    activeOpacity={PRESS_OPACITY}
                    onPress={() => void open(s)}
                    disabled={!!pending}
                    accessibilityRole="button"
                    accessibilityLabel={`${s.title}, ${s.genre}${s.difficulty ? `, ${s.difficulty}` : ''}, ${meta}`}
                    style={[styles.scene, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.divider }]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <View style={styles.row}>
                        <Text style={{ flex: 1, fontFamily: fonts.semibold, fontSize: 13, color: theme.accent }}>{s.genre}</Text>
                        {s.difficulty ? <Text style={{ fontFamily: fonts.regular, fontSize: 13, color: theme.muted }}>{s.difficulty}</Text> : null}
                      </View>
                      <Text style={{ fontFamily: fonts.bold, fontSize: 17, color: theme.text }}>{s.title}</Text>
                      {s.synopsis ? <Text numberOfLines={2} style={{ fontFamily: fonts.regular, fontSize: 15, lineHeight: 20, color: theme.muted }}>{s.synopsis}</Text> : null}
                      <Text style={{ fontFamily: fonts.regular, fontSize: 13, color: theme.muted, marginTop: 2 }}>{meta}</Text>
                    </View>
                    {busy ? <ActivityIndicator color={theme.accent} /> : <Icon name="forward" size={16} color={theme.muted} />}
                  </TouchableOpacity>
                );
              })}
            </Card>
          </View>
        )}
      </ScrollView>
      <PickerSheet open={picking} title="Category" options={genres.map((g) => ({ value: g, label: g }))} value={genre} onPick={setGenre} onClose={() => setPicking(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  h1: { fontFamily: fonts.bold, fontSize: 34, letterSpacing: -0.6 },
  section: { fontFamily: fonts.semibold, fontSize: 20 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  scene: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
});
