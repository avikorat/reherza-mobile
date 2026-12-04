import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import Icon from '../components/Icon';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen from '../components/Screen';
import Card from '../components/Card';
import GradientButton from '../components/GradientButton';
import OutlineButton from '../components/OutlineButton';
import { MoreButton, NavBar } from '../components/Bits';
import { showMenu } from '../lib/menu';
import { useTheme } from '../ThemeContext';
import { History, SelfTapes, Sessions } from '../api';
import { formatScriptTitle } from '../lib/format';
import { fonts, PRESS_OPACITY } from '../theme';
import type { HistoryDetail, HistoryEntry, RootStackParamList } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'HistoryScript'>;

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const m = Math.floor(seconds / 60);
  return `${m}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
}

const longDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });

function TapePlayer({ url }: { url: string }) {
  const player = useVideoPlayer({ uri: url });
  return <VideoView player={player} style={styles.video} nativeControls contentFit="contain" />;
}

// The web's /history/:id — every rehearsal and self-tape recorded against one
// script, with play, download (share sheet on a phone) and delete.
export default function HistoryScriptScreen({ navigation, route }: Props) {
  const { theme } = useTheme();
  const projectId = route.params.id;
  const [data, setData] = useState<HistoryDetail | null>(null);
  const [failed, setFailed] = useState(false);
  const [tapeUrls, setTapeUrls] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    () =>
      History.forProject(projectId)
        .then((d) => { setData(d); setFailed(false); })
        .catch(() => setFailed(true)),
    [projectId]
  );
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const play = async (e: HistoryEntry) => {
    setBusyId(e.id);
    try {
      const { url } = await SelfTapes.downloadUrl(e.projectId, e.id);
      setTapeUrls((p) => ({ ...p, [e.id]: url }));
    } catch {
      Alert.alert("Couldn't load this self-tape", 'Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  const download = async (e: HistoryEntry) => {
    setBusyId(e.id);
    try {
      const { url } = await SelfTapes.downloadUrl(e.projectId, e.id);
      const ext = e.mimeType?.includes('mp4') ? 'mp4' : e.mimeType?.includes('quicktime') ? 'mov' : 'webm';
      const stamp = new Date(e.createdAt).toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const { uri } = await FileSystem.downloadAsync(url, `${FileSystem.cacheDirectory}reherza-selftape-${stamp}.${ext}`);
      if (!(await Sharing.isAvailableAsync())) throw new Error('unavailable');
      await Sharing.shareAsync(uri, { mimeType: e.mimeType || 'video/mp4' });
    } catch {
      Alert.alert("Couldn't download this self-tape", 'Please try again.');
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = (e: HistoryEntry) => {
    const tape = e.kind === 'selftape';
    const label = tape ? 'self-tape' : 'recording';
    Alert.alert(
      tape ? 'Delete this self-tape?' : 'Delete this recording?',
      tape
        ? `The take from ${longDate(e.createdAt)} will be removed for good. You can't re-shoot it from that day.`
        : `The audio from ${longDate(e.createdAt)} will be removed for good. The rehearsal keeps its date and score — only the recording goes.`,
      [
        { text: 'Keep it', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              if (tape) await SelfTapes.remove(e.projectId, e.id);
              else await Sessions.deleteRecording(e.projectId, e.id);
              setTapeUrls((p) => { const n = { ...p }; delete n[e.id]; return n; });
              await load();
              Alert.alert(`Deleted this ${label}.`);
            } catch {
              Alert.alert(`Couldn't delete this ${label}`, 'Please try again.');
            }
          },
        },
      ]
    );
  };

  const title = data ? formatScriptTitle(data.title) : '';
  const openResults = (e: HistoryEntry) => navigation.navigate('SessionResults', { projectId: e.projectId, sessionId: e.id });
  const menu = (e: HistoryEntry) =>
    showMenu(
      e.kind === 'selftape'
        ? [
            { label: 'Download', onPress: () => void download(e) },
            { label: 'Delete self-tape', destructive: true, onPress: () => confirmDelete(e) },
          ]
        : [
            { label: 'View results', onPress: () => openResults(e) },
            { label: 'Delete audio only', destructive: true, onPress: () => confirmDelete(e) },
          ]
    );

  // Entries arrive newest first; group them under one header per day.
  const days: Array<{ day: string; entries: HistoryEntry[] }> = [];
  for (const e of data?.entries ?? []) {
    const day = new Date(e.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    if (days[days.length - 1]?.day === day) days[days.length - 1].entries.push(e);
    else days.push({ day, entries: [e] });
  }

  // Design spec v5, screen 07.
  return (
    <Screen padded={false}>
      <NavBar onBack={() => navigation.goBack()} backLabel="History" />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, gap: 16 }}>
        {failed && !data ? (
          <Card style={{ alignItems: 'center' }} padding={24}>
            <Text style={[styles.h3, { color: theme.text }]}>Couldn't load this script's history</Text>
            <Text style={[styles.body, { color: theme.muted }]}>It may have been deleted, or the list just failed to load.</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <GradientButton small label="Try again" onPress={() => void load()} />
              <OutlineButton small label="Back to History" onPress={() => navigation.goBack()} />
            </View>
          </Card>
        ) : !data ? (
          <ActivityIndicator color={theme.accent} style={{ paddingVertical: 24 }} />
        ) : (
          <>
            <View>
              <Text style={[styles.h1, { color: theme.text }]} accessibilityRole="header">{title}</Text>
              <Text style={{ fontFamily: fonts.regular, fontSize: 17, color: theme.muted, marginTop: 2, fontVariant: ['tabular-nums'] }}>
                {data.rehearsalCount} rehearsal{data.rehearsalCount === 1 ? '' : 's'} · {data.selftapeCount} self-tape{data.selftapeCount === 1 ? '' : 's'}
              </Text>
              <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => navigation.navigate('ScriptDetail', { id: projectId })} accessibilityRole="link" style={styles.link}>
                <Text style={{ fontFamily: fonts.regular, fontSize: 17, color: theme.accent }}>Open script</Text>
              </TouchableOpacity>
            </View>

            {data.entries.length === 0 ? (
              <Card padding={24}><Text style={[styles.body, { color: theme.muted }]}>Nothing recorded against this script yet.</Text></Card>
            ) : null}

            {days.map(({ day, entries }) => (
              <View key={day} style={{ gap: 8 }}>
                <Text style={[styles.section, { color: theme.text }]} accessibilityRole="header">{day}</Text>
                <Card padding={0}>
                  {entries.map((e, i) => {
                    const tape = e.kind === 'selftape';
                    const url = tapeUrls[e.id];
                    const busy = busyId === e.id;
                    const time = new Date(e.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
                    const kind = `${tape ? 'Self-tape' : 'Rehearsal'} · ${formatDuration(e.durationSeconds)}`;
                    const detail = tape ? null : [e.confidenceScore == null ? 'Not scored' : `Score: ${e.confidenceScore}`, e.hasRecording ? null : 'No recording'].filter(Boolean).join(' · ');
                    // A self-tape plays here; a rehearsal opens its results, where the scene replays.
                    const onMain = tape ? () => (url ? setTapeUrls((p) => { const n = { ...p }; delete n[e.id]; return n; }) : void play(e)) : () => openResults(e);
                    return (
                      <View key={`${e.kind}-${e.id}`} style={[styles.entry, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.divider }]}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={onMain} disabled={busy} accessibilityRole="button" accessibilityLabel={`${kind}, ${time}${detail ? `, ${detail}` : ''}`} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 44 }}>
                            <View style={{ flex: 1 }}>
                              <Text style={{ fontFamily: fonts.semibold, fontSize: 17, color: theme.text }}>{time}</Text>
                              <Text style={[styles.meta, { color: theme.muted }]}>{kind}</Text>
                              {detail ? <Text style={[styles.meta, { color: theme.muted }]}>{detail}</Text> : null}
                            </View>
                            {busy ? (
                              <ActivityIndicator color={theme.accent} style={styles.icon44} />
                            ) : tape || e.hasRecording ? (
                              <View style={styles.icon44}><Icon name={url ? 'up' : 'play'} size={url ? 18 : 28} color={theme.accent} /></View>
                            ) : (
                              <View style={styles.icon44}><Icon name="forward" size={16} color={theme.muted} /></View>
                            )}
                          </TouchableOpacity>
                          {/* A rehearsal with no audio left has nothing to download or delete. */}
                          {tape || e.hasRecording ? <MoreButton label={`Actions for ${kind}, ${time}`} onPress={() => menu(e)} /> : null}
                        </View>
                        {url ? <TapePlayer url={url} /> : null}
                      </View>
                    );
                  })}
                </Card>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  h1: { fontFamily: fonts.bold, fontSize: 28, letterSpacing: -0.5 },
  h3: { fontFamily: fonts.semibold, fontSize: 17, textAlign: 'center' },
  section: { fontFamily: fonts.semibold, fontSize: 20 },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 4 },
  meta: { fontFamily: fonts.regular, fontSize: 15, marginTop: 1 },
  link: { minHeight: 40, justifyContent: 'center', alignSelf: 'flex-start' },
  entry: { paddingLeft: 16, paddingRight: 4, paddingVertical: 10 },
  icon44: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  video: { width: '100%', aspectRatio: 16 / 9, borderRadius: 8, backgroundColor: '#000', marginTop: 10, marginRight: 12 },
});
