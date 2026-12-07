import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Pressable, ActivityIndicator, Alert } from 'react-native';
import Icon from '../components/Icon';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as Sharing from 'expo-sharing';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen from '../components/Screen';
import Card from '../components/Card';
import ScenePlayer from '../components/ScenePlayer';
import { ListRow, MoreButton, NavBar } from '../components/Bits';
import { showMenu } from '../lib/menu';
import { useToast } from '../components/Toast';
import { useTheme } from '../ThemeContext';
import { formatScriptTitle } from '../lib/format';
import { useOffline } from '../lib/offline';
import { deleteRecording, fileUri, listRecordings, updateRecording, uploadTake, type DeviceRecording } from '../lib/recordings';
import { fonts, PRESS_OPACITY, material, md, radii, typo } from '../theme';
import type { RootStackParamList } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'DeviceRecordings'>;

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(0.1, bytes / 1e6).toFixed(1)} MB`);

function TapePlayer({ uri }: { uri: string }) {
  const player = useVideoPlayer({ uri });
  return <VideoView player={player} style={styles.video} nativeControls contentFit="contain" />;
}

// Every rehearsal and self-tape kept on this phone (lib/recordings), playable
// with no connection.
export default function DeviceRecordingsScreen({ navigation, route }: Props) {
  const { theme } = useTheme();
  const toast = useToast();
  const offline = useOffline();
  const [recs, setRecs] = useState<DeviceRecording[] | null>(null);
  const [open, setOpen] = useState<string | null>(route.params?.open ?? null);
  const [uploading, setUploading] = useState<string | null>(null);

  const load = useCallback(() => { void listRecordings().then(setRecs); }, []);
  useFocusEffect(load);

  const remove = (r: DeviceRecording) => {
    const elsewhere = r.kind === 'selftape'
      ? r.uploaded ? 'The copy in your account stays.' : 'This is the only copy.'
      : r.sessionId ? 'Its results in your account stay.' : 'This is the only copy.';
    Alert.alert(`Delete this ${r.kind === 'selftape' ? 'self-tape' : 'recording'} from this phone?`, `Only this phone's copy is deleted. ${elsewhere}`, [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void deleteRecording(r).then(load, () => Alert.alert("Couldn't delete it", 'Please try again.')) },
    ]);
  };

  const share = async (r: DeviceRecording) => {
    if (!r.file) return;
    if (!(await Sharing.isAvailableAsync())) { Alert.alert('Sharing unavailable', 'This device cannot share files.'); return; }
    await Sharing.shareAsync(fileUri(r, r.file), { mimeType: r.mimeType || 'video/mp4' });
  };

  const upload = async (r: DeviceRecording) => {
    if (!r.projectId || !r.file) return;
    setUploading(r.id);
    try {
      await uploadTake({ projectId: r.projectId, uri: fileUri(r, r.file), mimeType: r.mimeType || 'video/mp4', durationMs: r.durationSeconds * 1000 });
      await updateRecording(r, { uploaded: true });
      toast({ title: 'Take saved', description: "Saved to your account. It'll be here next time, on any device." });
      load();
    } catch {
      toast({ title: "Couldn't save this take", description: 'It stays on this phone. Please try again.', variant: 'destructive' });
    } finally {
      setUploading(null);
    }
  };

  const total = (recs ?? []).reduce((n, r) => n + r.bytes, 0);
  const info = () =>
    Alert.alert('Kept on this phone', 'Every rehearsal and self-tape you record is kept here, so you can play it back any time, even offline. Deleting one here removes only this phone\'s copy.');
  const menu = (r: DeviceRecording) =>
    showMenu([
      ...(r.kind === 'selftape' && r.file ? [{ label: 'Share', onPress: () => void share(r) }] : []),
      { label: 'Delete from this phone', destructive: true, onPress: () => remove(r) },
    ]);

  const countLine = recs ? `${recs.length} ${recs.length === 1 ? 'recording' : 'recordings'}${recs.length ? ` · ${size(total)}` : ''}` : ' ';

  // Android (Material review, 05): ListItem rows, the status and its action in
  // primary on the third line, play_circle to play, and Share / Delete (with
  // the deletion's scope spelled out) on the row's long-press menu.
  if (material) {
    return (
      <Screen padded={false}>
        <NavBar title="Recordings" onBack={() => navigation.goBack()} right={<MoreButton onPress={() => showMenu([{ label: 'About recordings on this phone', onPress: info }])} />} />
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, gap: 8 }}>
          <Text style={[md.body, { color: theme.muted }]}>{countLine}</Text>
          {!recs ? (
            <ActivityIndicator color={theme.accent} style={{ paddingVertical: 24 }} />
          ) : recs.length === 0 ? (
            <Card padding={24} style={{ alignItems: 'center', marginTop: 8 }}>
              <Text style={[md.titleMedium, { color: theme.text }]}>Nothing here yet</Text>
              <Text style={[md.body, { color: theme.muted, textAlign: 'center', marginTop: 4 }]}>Rehearsals and self-tapes you record will appear here.</Text>
            </Card>
          ) : (
            <View>
              {recs.map((r) => {
                const tape = r.kind === 'selftape';
                const expanded = open === r.id;
                const title = formatScriptTitle(r.title) || 'Untitled script';
                const playable = (tape && !!r.file) || (!tape && !!r.clips?.length);
                const status = tape
                  ? r.uploaded ? 'Saved to your account' : 'On device only'
                  : r.offline ? 'Recorded offline · not analyzed' : r.sessionId ? 'Results available' : 'On device only';
                const action = tape && !r.uploaded && r.projectId && !offline
                  ? { label: uploading === r.id ? 'Saving…' : 'Save to account', run: () => void upload(r) }
                  : !tape && r.sessionId && r.projectId && !offline
                    ? { label: 'View results', run: () => navigation.navigate('SessionResults', { projectId: r.projectId!, sessionId: r.sessionId! }) }
                    : null;
                const day = new Date(r.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
                return (
                  <View key={r.id}>
                    <ListRow
                      title={title}
                      subtitle={`${tape ? 'Self-tape' : 'Rehearsal'} · ${clock(r.durationSeconds)} · ${day}`}
                      extra={
                        <Pressable onPress={action?.run} disabled={!action || uploading === r.id} hitSlop={{ top: 8, bottom: 8 }} accessibilityRole={action ? 'button' : 'text'} accessibilityLabel={action ? `${status}. ${action.label}` : status}>
                          <Text style={[md.label, { color: theme.accent }]}>{status}{action ? ` · ${action.label}` : ''}</Text>
                        </Pressable>
                      }
                      trailing={playable ? (expanded ? <Icon name="up" size={24} color={theme.accent} /> : 'play') : undefined}
                      onPress={playable ? () => setOpen(expanded ? null : r.id) : () => menu(r)}
                      onLongPress={() => menu(r)}
                      accessibilityLabel={playable ? `${expanded ? 'Hide' : 'Play'} ${title}` : title}
                    />
                    {expanded && tape && r.file ? <TapePlayer uri={fileUri(r, r.file)} /> : null}
                    {expanded && !tape && r.clips?.length ? (
                      <View style={{ marginTop: 10 }}>
                        <ScenePlayer clips={r.clips} sourceOf={(c) => ({ uri: fileUri(r, c.file) })} />
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      </Screen>
    );
  }

  // iOS (design review v7, 05): one neutral card per recording, a single play
  // control, the status and its action under the title, and Share / Delete
  // (with the deletion's scope spelled out) in the card's menu.
  return (
    <Screen padded={false}>
      <NavBar onBack={() => navigation.goBack()} />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, gap: 12 }}>
        <View>
          <Text style={[typo.headline, { color: theme.text }]} accessibilityRole="header">Recordings</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={[typo.body, { color: theme.muted, fontVariant: ['tabular-nums'] }]}>{countLine}</Text>
            <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={info} accessibilityRole="button" accessibilityLabel="About recordings on this phone" style={styles.icon44}>
              <Icon name="info" size={22} color={theme.accent} />
            </TouchableOpacity>
          </View>
        </View>

        {!recs ? (
          <ActivityIndicator color={theme.accent} style={{ paddingVertical: 24 }} />
        ) : recs.length === 0 ? (
          <Card padding={24} style={{ alignItems: 'center' }}>
            <Text style={[styles.h3, { color: theme.text }]}>Nothing here yet</Text>
            <Text style={[styles.body, { color: theme.muted }]}>Rehearsals and self-tapes you record will appear here.</Text>
          </Card>
        ) : recs.map((r) => {
          const tape = r.kind === 'selftape';
          const expanded = open === r.id;
          const title = formatScriptTitle(r.title) || 'Untitled script';
          const playable = (tape && !!r.file) || (!tape && !!r.clips?.length);
          const status = tape
            ? r.uploaded ? 'Also saved to your account' : 'On device only'
            : r.offline ? 'Recorded offline · not analyzed' : r.sessionId ? 'Results available' : 'On device only';
          const action = tape && !r.uploaded && r.projectId && !offline
            ? { label: uploading === r.id ? 'Saving to your account…' : 'Save to account', run: () => void upload(r) }
            : !tape && r.sessionId && r.projectId && !offline
              ? { label: 'View results', run: () => navigation.navigate('SessionResults', { projectId: r.projectId!, sessionId: r.sessionId! }) }
              : null;
          const day = new Date(r.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
          return (
            <View key={r.id} style={[styles.card, { backgroundColor: theme.surfaceAlt }]}>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Icon name={tape ? 'video' : 'mic'} size={22} color={theme.text} style={{ marginTop: 1 }} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text numberOfLines={2} style={[typo.rowTitle, { color: theme.text }]}>{title}</Text>
                  <Text style={[typo.body, { color: theme.muted }]}>{tape ? 'Self-tape' : 'Rehearsal'} · {clock(r.durationSeconds)} · {day}</Text>
                  <Text style={[typo.small, { color: theme.muted, marginTop: 2 }]}>{status}</Text>
                  {action ? (
                    <TouchableOpacity activeOpacity={PRESS_OPACITY} disabled={uploading === r.id} onPress={action.run} accessibilityRole="button" style={styles.link}>
                      <Text style={[typo.label, { color: theme.accent }]}>{action.label}</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
                <View style={{ alignItems: 'flex-end', justifyContent: 'space-between' }}>
                  {playable ? (
                    <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => setOpen(expanded ? null : r.id)} accessibilityRole="button" accessibilityLabel={expanded ? `Hide ${title}` : `Play ${title}`} style={styles.icon44}>
                      <Icon name={expanded ? 'up' : 'play'} size={expanded ? 18 : 26} color={theme.accent} />
                    </TouchableOpacity>
                  ) : <View />}
                  <MoreButton label={`Actions for ${title}`} color={theme.muted} onPress={() => menu(r)} />
                </View>
              </View>

              {expanded && tape && r.file ? <TapePlayer uri={fileUri(r, r.file)} /> : null}
              {expanded && !tape && r.clips?.length ? (
                <View style={{ marginTop: 10 }}>
                  <ScenePlayer clips={r.clips} sourceOf={(c) => ({ uri: fileUri(r, c.file) })} />
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  h3: { ...fonts.semibold, fontSize: 17, textAlign: 'center' },
  body: { ...fonts.regular, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 4 },
  card: { borderRadius: radii.card, paddingLeft: 14, paddingRight: 4, paddingVertical: 10 },
  link: { minHeight: 32, justifyContent: 'center', alignSelf: 'flex-start' },
  icon44: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  video: { width: '100%', aspectRatio: 9 / 16, maxHeight: 420, borderRadius: 8, backgroundColor: '#000', marginTop: 10 },
});
