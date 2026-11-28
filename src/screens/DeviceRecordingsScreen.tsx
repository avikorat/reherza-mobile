import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as Sharing from 'expo-sharing';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen from '../components/Screen';
import Card from '../components/Card';
import ScenePlayer from '../components/ScenePlayer';
import { BackButton } from '../components/Bits';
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
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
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
    Alert.alert(`Delete this ${r.kind === 'selftape' ? 'self-tape' : 'recording'} from this phone?`, elsewhere, [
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

  return (
    <Screen padded={false}>
      <View style={styles.header}>
        <BackButton onPress={() => navigation.goBack()} />
        <Text style={{ flex: 1, fontFamily: fonts.bold, fontSize: 15, color: theme.text }}>On this phone</Text>
      </View>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, gap: 10 }}>
        <Text style={{ fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: theme.muted }}>
          Every rehearsal and self-tape you record is kept here, so you can play it back any time, even offline.
          {recs?.length ? ` ${recs.length} ${recs.length === 1 ? 'recording' : 'recordings'} · ${size(total)}.` : ''}
        </Text>

        {!recs ? (
          <ActivityIndicator color={theme.accent} style={{ paddingVertical: 24 }} />
        ) : recs.length === 0 ? (
          <Card padding={24} style={{ alignItems: 'center' }}>
            <Text style={[styles.h3, { color: theme.text }]}>Nothing here yet</Text>
            <Text style={[styles.body, { color: theme.muted }]}>Rehearsals and self-tapes you record will appear here.</Text>
          </Card>
        ) : (
          recs.map((r) => {
            const tape = r.kind === 'selftape';
            const expanded = open === r.id;
            const status = tape
              ? r.uploaded ? 'Also in your account' : 'Only on this phone'
              : r.offline ? 'Recorded offline · not analyzed' : r.sessionId ? 'Results in your account' : 'Only on this phone';
            return (
              <View key={r.id} style={[styles.entry, { borderColor: theme.border }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Feather name={tape ? 'video' : 'mic'} size={18} color={theme.muted} style={{ width: 24 }} />
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={1} style={{ fontFamily: fonts.bold, fontSize: 13.5, color: theme.text }}>{formatScriptTitle(r.title) || 'Untitled script'}</Text>
                    <Text style={{ fontFamily: fonts.regular, fontSize: 11.5, color: theme.muted }}>
                      {tape ? 'Self-tape' : 'Rehearsal'} · {clock(r.durationSeconds)} · {when(r.createdAt)}
                    </Text>
                    <Text style={{ fontFamily: fonts.semibold, fontSize: 11, color: theme.muted, marginTop: 2 }}>{status}</Text>
                  </View>
                  <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => setOpen(expanded ? null : r.id)} accessibilityRole="button" style={styles.action}>
                    <Text style={[styles.actionText, { color: theme.accent }]}>{expanded ? 'Hide' : '▶ Play'}</Text>
                  </TouchableOpacity>
                  {tape ? (
                    <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => void share(r)} accessibilityRole="button" accessibilityLabel="Share this self-tape" style={styles.action}>
                      <Feather name="share" size={16} color={theme.muted} />
                    </TouchableOpacity>
                  ) : null}
                  {tape || !expanded ? (
                    <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => remove(r)} accessibilityRole="button" accessibilityLabel="Delete from this phone" style={styles.action}>
                      <Feather name="trash-2" size={16} color={theme.muted} />
                    </TouchableOpacity>
                  ) : null}
                </View>

                {tape && !r.uploaded && r.projectId && !offline ? (
                  <TouchableOpacity activeOpacity={PRESS_OPACITY} disabled={uploading === r.id} onPress={() => void upload(r)} accessibilityRole="button" style={{ minHeight: 36, justifyContent: 'center', alignSelf: 'flex-start', marginLeft: 34 }}>
                    <Text style={[styles.actionText, { color: theme.accent }]}>{uploading === r.id ? 'Saving to your account…' : 'Save to account'}</Text>
                  </TouchableOpacity>
                ) : null}
                {!tape && r.sessionId && r.projectId && !offline ? (
                  <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => navigation.navigate('SessionResults', { projectId: r.projectId!, sessionId: r.sessionId! })} accessibilityRole="link" style={{ minHeight: 36, justifyContent: 'center', alignSelf: 'flex-start', marginLeft: 34 }}>
                    <Text style={[styles.actionText, { color: theme.accent }]}>View results →</Text>
                  </TouchableOpacity>
                ) : null}

                {expanded && tape && r.file ? <TapePlayer uri={fileUri(r, r.file)} /> : null}
                {expanded && !tape && r.clips?.length ? (
                  <View style={{ marginTop: 10 }}>
                    <ScenePlayer clips={r.clips} sourceOf={(c) => ({ uri: fileUri(r, c.file) })} title={formatScriptTitle(r.title)} onDelete={() => remove(r)} />
                  </View>
                ) : null}
              </View>
            );
          })
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 8 },
  h3: { fontFamily: fonts.bold, fontSize: 17, textAlign: 'center' },
  body: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, textAlign: 'center', marginTop: 4 },
  entry: { borderWidth: 1, borderRadius: 12, padding: 12 },
  action: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontFamily: fonts.bold, fontSize: 12 },
  video: { width: '100%', aspectRatio: 9 / 16, maxHeight: 420, borderRadius: 8, backgroundColor: '#000', marginTop: 10 },
});
