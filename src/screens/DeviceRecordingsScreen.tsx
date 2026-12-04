import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import Icon from '../components/Icon';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as Sharing from 'expo-sharing';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen from '../components/Screen';
import Card from '../components/Card';
import ScenePlayer from '../components/ScenePlayer';
import { MoreButton, NavBar } from '../components/Bits';
import { showMenu } from '../lib/menu';
import { useToast } from '../components/Toast';
import { useTheme } from '../ThemeContext';
import { formatScriptTitle } from '../lib/format';
import { useOffline } from '../lib/offline';
import { deleteRecording, fileUri, listRecordings, updateRecording, uploadTake, type DeviceRecording } from '../lib/recordings';
import { fonts, PRESS_OPACITY } from '../theme';
import type { RootStackParamList } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'DeviceRecordings'>;

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(0.1, bytes / 1e6).toFixed(1)} MB`);
const when = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
};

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

  // Design spec v5, screen 05: one grouped list, one play control per row,
  // and Share / Delete in the row's menu.
  return (
    <Screen padded={false}>
      <NavBar onBack={() => navigation.goBack()} backLabel="History" />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, gap: 16 }}>
        <View>
          <Text style={[styles.h1, { color: theme.text }]} accessibilityRole="header">Recordings</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ fontFamily: fonts.regular, fontSize: 17, color: theme.muted }}>
              {recs ? `${recs.length} ${recs.length === 1 ? 'recording' : 'recordings'}${recs.length ? ` · ${size(total)}` : ''}` : ' '}
            </Text>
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
        ) : (
          <Card padding={0}>
            {recs.map((r, n) => {
              const tape = r.kind === 'selftape';
              const expanded = open === r.id;
              const title = formatScriptTitle(r.title) || 'Untitled script';
              const status = tape
                ? r.uploaded ? 'Also saved to your account' : 'On device only'
                : r.offline ? 'Recorded offline · not analyzed' : r.sessionId ? 'Results available' : 'On device only';
              return (
                <View key={r.id} style={[styles.entry, n > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.divider }]}>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <Icon name={tape ? 'video' : 'mic'} size={20} color={theme.muted} style={{ marginTop: 2 }} />
                    <View style={{ flex: 1 }}>
                      <Text numberOfLines={1} style={{ fontFamily: fonts.semibold, fontSize: 17, color: theme.text }}>{title}</Text>
                      <Text style={[styles.meta, { color: theme.muted }]}>{tape ? 'Self-tape' : 'Rehearsal'} · {clock(r.durationSeconds)}</Text>
                      <Text style={[styles.meta, { color: theme.muted }]}>{when(r.createdAt)}</Text>
                      <Text style={[styles.meta, { color: theme.muted }]}>{status}</Text>
                      {tape && !r.uploaded && r.projectId && !offline ? (
                        <TouchableOpacity activeOpacity={PRESS_OPACITY} disabled={uploading === r.id} onPress={() => void upload(r)} accessibilityRole="button" style={styles.link}>
                          <Text style={[styles.linkText, { color: theme.accent }]}>{uploading === r.id ? 'Saving to your account…' : 'Save to account'}</Text>
                        </TouchableOpacity>
                      ) : null}
                      {!tape && r.sessionId && r.projectId && !offline ? (
                        <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => navigation.navigate('SessionResults', { projectId: r.projectId!, sessionId: r.sessionId! })} accessibilityRole="link" style={styles.link}>
                          <Text style={[styles.linkText, { color: theme.accent }]}>View results</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'center' }}>
                      {(tape && r.file) || (!tape && r.clips?.length) ? (
                        <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => setOpen(expanded ? null : r.id)} accessibilityRole="button" accessibilityLabel={expanded ? `Hide ${title}` : `Play ${title}`} style={styles.icon44}>
                          <Icon name={expanded ? 'up' : 'play'} size={expanded ? 18 : 28} color={theme.accent} />
                        </TouchableOpacity>
                      ) : null}
                      <MoreButton label={`Actions for ${title}`} onPress={() => menu(r)} />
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
          </Card>
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  h1: { fontFamily: fonts.bold, fontSize: 34, letterSpacing: -0.6 },
  h3: { fontFamily: fonts.semibold, fontSize: 17, textAlign: 'center' },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 4 },
  entry: { paddingLeft: 16, paddingRight: 4, paddingVertical: 12 },
  meta: { fontFamily: fonts.regular, fontSize: 15, marginTop: 1 },
  link: { minHeight: 36, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: { fontFamily: fonts.regular, fontSize: 17 },
  icon44: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  video: { width: '100%', aspectRatio: 9 / 16, maxHeight: 420, borderRadius: 8, backgroundColor: '#000', marginTop: 10 },
});
