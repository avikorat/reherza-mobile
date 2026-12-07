import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator } from 'react-native';
import { useFocusEffect, type CompositeScreenProps } from '@react-navigation/native';
import { useBottomTabBarHeight, type BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen, { SCREEN_EDGES_TABS } from '../components/Screen';
import PickerSheet from '../components/PickerSheet';
import Icon from '../components/Icon';
import { Chip, ChipRow, RIPPLE, SearchField, SectionTitle } from '../components/Bits';
import { useToast } from '../components/Toast';
import { useTheme } from '../ThemeContext';
import { DemoScenes } from '../api';
import { fonts, palette, PRESS_OPACITY, material, md, mdShape, typo } from '../theme';
import type { DemoScene, RootStackParamList, TabParamList } from '../types';

type Props = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'Library'>,
  NativeStackScreenProps<RootStackParamList>
>;

// Same order as the web's filter row; any genre not listed follows.
const GENRE_ORDER = ['Drama', 'Comedy', 'Thriller', 'Romance', 'Sitcom', 'Action', 'Voice Acting', 'Audition Monologues', 'TV Scene', 'Film Scene'];

// The web's /playhouse ("Reherza Library").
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

  // Library (Android: Material review, 11; iOS: design review v7, 11): search,
  // All / Drama / Comedy chips with More for every category, then each scene
  // as one tappable card that opens it.
  const quick = ['All', 'Drama', 'Comedy'];
  const inMore = !quick.includes(genre);
  // iOS tints the genre tag: sand for Drama, mint for Comedy, blue otherwise.
  const tagBg = (g?: string | null) =>
    theme.key === 'stage' ? theme.accentSurface : g === 'Drama' ? palette.sand : g === 'Comedy' ? palette.mint : theme.accentSurface;
  return (
    <Screen padded={false} edges={SCREEN_EDGES_TABS}>
      {/* The title and search stay put while the scenes scroll. */}
      <View style={styles.fixedHead}>
        <Text style={[typo.largeTitle, { color: theme.text, paddingVertical: material ? 14 : 8 }]} accessibilityRole="header">Library</Text>
        <SearchField value={query} onChangeText={setQuery} placeholder="Search scenes" />
      </View>
      <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: tabBarHeight + 24, gap: 16 }}>
        <ChipRow>
          {quick.map((g) => <Chip key={g} label={g} selected={genre === g} onPress={() => setGenre(g)} />)}
          <Chip label={inMore ? genre : 'More'} menu selected={inMore} onPress={() => scenes && setPicking(true)} accessibilityLabel={`More categories${inMore ? `, ${genre}` : ''}`} />
        </ChipRow>
        {!scenes ? (
          <ActivityIndicator color={theme.accent} style={{ paddingVertical: 24 }} />
        ) : (
          <View style={{ gap: 16 }}>
            <SectionTitle title="Explore scenes" />
            {filtered.length === 0 ? (
              <Text style={[typo.body, { color: theme.muted }]}>{q ? `No scenes match “${query.trim()}”.` : 'No scenes in this category yet.'}</Text>
            ) : filtered.map((s) => {
              const meta = [`${s.characterCount} character${s.characterCount === 1 ? '' : 's'}`, `${s.lineCount} lines`, s.estimatedDuration].filter(Boolean).join(' · ');
              return (
                <Pressable
                  key={s.slug}
                  onPress={() => void open(s)}
                  disabled={!!pending}
                  android_ripple={RIPPLE}
                  accessibilityRole="button"
                  accessibilityLabel={`${s.title}, ${s.genre}${s.difficulty ? `, ${s.difficulty}` : ''}, ${meta}`}
                  style={({ pressed }) => [styles.mdCard, { backgroundColor: theme.surfaceAlt }, !material && pressed && { opacity: PRESS_OPACITY }]}
                >
                  <View style={styles.row}>
                    {material ? (
                      <Text style={[md.label, { flex: 1, color: theme.accent }]}>{s.genre}</Text>
                    ) : (
                      <View style={{ flex: 1, alignItems: 'flex-start' }}>
                        <Text style={[styles.tag, { backgroundColor: tagBg(s.genre), color: theme.text }]}>{s.genre}</Text>
                      </View>
                    )}
                    {s.difficulty ? <Text style={[material ? md.label : typo.small, { color: theme.muted }]}>{s.difficulty}</Text> : null}
                  </View>
                  <Text style={[material ? { ...fonts.medium, fontSize: 22, lineHeight: 28 } : typo.titleLarge, { color: theme.text, marginTop: 8 }]}>{s.title}</Text>
                  <View style={[styles.row, { gap: 16, marginTop: 4 }]}>
                    <Text numberOfLines={2} style={[material ? md.bodyLarge : typo.body, { flex: 1, color: theme.muted }]}>{s.synopsis ?? ''}</Text>
                    {pending === s.slug ? <ActivityIndicator color={theme.accent} /> : <Icon name="forward" size={material ? 24 : 16} color={theme.text} />}
                  </View>
                  <Text style={[material ? md.body : typo.small, { color: theme.muted, marginTop: material ? 20 : 14 }]}>{meta}</Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
      <PickerSheet open={picking} title="Category" options={genres.map((g) => ({ value: g, label: g }))} value={genre} onPick={setGenre} onClose={() => setPicking(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tag: { ...fonts.semibold, fontSize: 13, lineHeight: 18, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 999, overflow: 'hidden' },
  mdCard: { borderRadius: mdShape.card, padding: 16, overflow: 'hidden' },
  fixedHead: { paddingHorizontal: 20, paddingTop: material ? 8 : 12, paddingBottom: 8, gap: 16 },
});
