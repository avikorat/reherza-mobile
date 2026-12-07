import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Alert } from 'react-native';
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
import { ListRow, MoreButton, NavBar, TextButton } from '../components/Bits';
import { showMenu } from '../lib/menu';
import { useTheme } from '../ThemeContext';
import { History, SelfTapes, Sessions } from '../api';
import { formatScriptTitle } from '../lib/format';
import { fonts, material, md, typo } from '../theme';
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

  // Grouped by date (Android: Material review, 07; iOS: design review v7, 07):
  // a row opens its results (a self-tape plays), play only where media exists,
  // and download/delete on the row's long-press menu.
  return (
    <Screen padded={false}>
      <NavBar
        title={material ? 'Script history' : undefined}
        onBack={() => navigation.goBack()}
        right={material ? <MoreButton onPress={() => showMenu([{ label: 'Open script', onPress: () => navigation.navigate('ScriptDetail', { id: projectId }) }], title)} /> : undefined}
      />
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
            <View style={{ gap: material ? 8 : 4 }}>
              <Text style={[typo.headline, { color: theme.text }]} accessibilityRole="header">{title}</Text>
              <Text style={[typo.body, { color: theme.muted, fontVariant: ['tabular-nums'] }]}>
                {data.rehearsalCount} rehearsal{data.rehearsalCount === 1 ? '' : 's'} · {data.selftapeCount} self-tape{data.selftapeCount === 1 ? '' : 's'}
              </Text>
              <TextButton align="left" label="Open script" onPress={() => navigation.navigate('ScriptDetail', { id: projectId })} />
            </View>
            {data.entries.length === 0 ? <Text style={[typo.body, { color: theme.muted }]}>Nothing recorded against this script yet.</Text> : null}
            {days.map(({ day, entries }) => (
              <View key={day}>
                <Text style={[material ? md.label : typo.section, { color: material ? theme.muted : theme.text, marginBottom: 4 }]} accessibilityRole="header">{day}</Text>
                {entries.map((e) => {
                  const tape = e.kind === 'selftape';
                  const url = tapeUrls[e.id];
                  const time = new Date(e.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
                  const score = tape ? null : e.confidenceScore == null ? 'Not scored' : `Score: ${e.confidenceScore}`;
                  const kind = tape
                    ? `Self-tape · ${formatDuration(e.durationSeconds)}`
                    : `Rehearsal · ${e.hasRecording ? formatDuration(e.durationSeconds) : 'No recording'}`;
                  // Android keeps the score on the supporting line; iOS puts it top-right.
                  const detail = material && score ? `${kind} · ${score}` : kind;
                  const media = tape || e.hasRecording;
                  const mark = busyId === e.id ? <ActivityIndicator color={theme.accent} /> : media ? (url ? <Icon name="up" size={24} color={theme.accent} /> : 'play' as const) : 'chevron' as const;
                  return (
                    <View key={`${e.kind}-${e.id}`}>
                      <ListRow
                        title={time}
                        titleBold
                        subtitle={detail}
                        trailing={material ? mark : (
                          <View style={{ alignItems: 'flex-end', gap: 6 }}>
                            {score ? <Text style={[typo.small, { color: theme.muted }]}>{score}</Text> : null}
                            {mark === 'play' ? <Icon name="play" size={24} color={theme.accent} /> : mark === 'chevron' ? <Icon name="forward" size={14} color={theme.muted} /> : mark}
                          </View>
                        )}
                        onPress={tape ? () => (url ? setTapeUrls((p) => { const n = { ...p }; delete n[e.id]; return n; }) : void play(e)) : () => openResults(e)}
                        onLongPress={media ? () => menu(e) : undefined}
                        accessibilityLabel={`${time}, ${detail}${!material && score ? `, ${score}` : ''}`}
                      />
                      {url ? <TapePlayer url={url} /> : null}
                    </View>
                  );
                })}
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  h3: { ...fonts.semibold, fontSize: 17, textAlign: 'center' },
  body: { ...fonts.regular, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 4 },
  video: { width: '100%', aspectRatio: 16 / 9, borderRadius: 8, backgroundColor: '#000', marginTop: 10, marginRight: 12 },
});
