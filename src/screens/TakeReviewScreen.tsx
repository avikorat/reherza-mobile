import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import Icon from '../components/Icon';
import { VideoView, useVideoPlayer } from 'expo-video';
import * as Sharing from 'expo-sharing';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen from '../components/Screen';
import { HeaderAction } from '../components/Bits';
import GradientButton from '../components/GradientButton';
import OutlineButton from '../components/OutlineButton';
import { useTheme } from '../ThemeContext';
import { ApiError } from '../api';
import { useOffline } from '../lib/offline';
import { getRecording, updateRecording, uploadTake, type DeviceRecording } from '../lib/recordings';
import { useToast } from '../components/Toast';
import { fonts, radii, palette, stageSurfaces, PRESS_OPACITY } from '../theme';
import type { RootStackParamList } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'TakeReview'>;

// Review a recorded self-tape. It is already kept on the phone (Studio saves
// it there first, see lib/recordings); Save also puts it in the account.
export default function TakeReviewScreen({ navigation, route }: Props) {
  const { theme } = useTheme();
  const { id: projectId, uri, durationMs, recordingId } = route.params;
  const kept = !!recordingId;
  const offline = useOffline();
  const rec = useRef<DeviceRecording | null>(null);
  useEffect(() => { if (recordingId) void getRecording(recordingId).then((r) => { rec.current = r; }); }, [recordingId]);
  const player = useVideoPlayer(uri ? { uri } : null);
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const mimeType = uri?.toLowerCase().endsWith('.mov') ? 'video/quicktime' : 'video/mp4';
  const secs = Math.round((durationMs || 0) / 1000);
  const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

  // Rewind to the first frame when the take ends, as the web's review player does.
  useEffect(() => {
    const sub = player.addListener('playToEnd', () => {
      setPlaying(false);
      player.currentTime = 0;
    });
    return () => sub.remove();
  }, [player]);

  const togglePlay = () => {
    if (playing) player.pause();
    else player.play();
    setPlaying(!playing);
  };

  const toast = useToast();

  // A take that couldn't be kept on the phone lives only in this screen, so
  // leaving or re-shooting asks.
  const guard = (where: 'exit' | 'new-take', go: () => void) => {
    if (saved || kept) { go(); return; }
    Alert.alert("This take isn't saved yet", `It's only on this device. ${where === 'exit' ? 'Leaving now' : 'Recording another take'} will discard it.`, [
      { text: 'Discard it', style: 'destructive', onPress: go },
      { text: 'Go back', style: 'cancel' },
      { text: 'Save it first', onPress: () => void save() },
    ]);
  };
  const newTake = () => guard('new-take', () => navigation.replace('Studio', { id: projectId }));
  const exit = () => guard('exit', () => navigation.goBack());

  const save = async () => {
    if (!uri || saving || saved) return;
    if (!projectId) {
      Alert.alert('No script attached', 'Open the Studio from a script to save takes against it.');
      return;
    }
    setSaving(true);
    try {
      await uploadTake({ projectId, uri, mimeType, durationMs: durationMs || secs * 1000 });
      if (recordingId) rec.current ??= await getRecording(recordingId);
      if (rec.current) rec.current = await updateRecording(rec.current, { uploaded: true }).catch(() => rec.current);
      setSaved(true);
      toast({ title: 'Take saved', description: "Saved to your account. It'll be here next time, on any device." });
    } catch (e) {
      const demo = e instanceof ApiError && e.status === 403;
      toast({
        title: demo ? "Saving isn't available on the demo account" : "Couldn't save this take",
        description: demo ? 'Sign up to keep your self-tapes.' : 'You can still export it. Please try again.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  const exportTape = async () => {
    if (!uri) return;
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(uri, { mimeType });
    } else {
      Alert.alert('Sharing unavailable', 'This device cannot share files.');
    }
  };

  return (
    <Screen>
      <View style={styles.header}>
        <HeaderAction icon="back" label="Back to script" color={theme.muted} onPress={exit} />
        <Text style={{ fontFamily: fonts.bold, fontSize: 16, color: theme.text }}>Review take</Text>
        <View style={{ width: 60 }} />
      </View>

      <View style={[styles.preview, { borderColor: theme.border }]}>
        {uri ? (
          <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />
        ) : null}
        <TouchableOpacity activeOpacity={PRESS_OPACITY}
          onPress={() => void togglePlay()}
          style={styles.playBtn}
          accessibilityRole="button"
          accessibilityLabel={playing ? 'Pause' : 'Play'}
        >
          <Icon name={playing ? 'pauseFill' : 'playFill'} size={22} color={palette.white} />
        </TouchableOpacity>
        <Text style={styles.duration}>{clock}</Text>
      </View>

      {/* Save state first, stated plainly — as on the web. */}
      <Text style={{ fontFamily: fonts.semibold, fontSize: 12.5, color: saved ? theme.success : theme.muted, textAlign: 'center', marginTop: 14 }}>
        {saved
          ? `✓ Saved to your account${kept ? ', and kept on this phone' : ''} — available next time, on any device.`
          : saving
            ? 'Saving to your account…'
            : kept
              ? offline
                ? "Kept on this phone. You're offline: save it to your account from History › On this device once you're back online."
                : 'Kept on this phone. Save it to your account to have it on any device too.'
              : 'Not saved yet — this take is only on this device until you save it.'}
      </Text>

      <View style={{ flexDirection: 'row', gap: 10, marginTop: 16, marginBottom: 12 }}>
        <OutlineButton icon="redo" label="New take" flex onPress={newTake} />
        <OutlineButton secondary icon="share" label="Export video" flex onPress={() => void exportTape()} />
      </View>
      {saving ? (
        <View style={{ paddingVertical: 16, marginBottom: 8, alignItems: 'center' }}>
          <ActivityIndicator color={theme.accent} />
          <Text style={{ fontFamily: fonts.semibold, fontSize: 12, color: theme.muted, marginTop: 8 }}>
            Saving…
          </Text>
        </View>
      ) : (
        <GradientButton icon={saved ? 'check' : undefined} label={saved ? 'Saved' : kept ? 'Save to account' : 'Save take'} disabled={saved || offline} onPress={() => void save()} style={[{ marginBottom: 8 }, (saved || offline) && { opacity: 0.7 }]} />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  preview: {
    // Fills whatever height is left, so the actions below always fit above the
    // system navigation bar. A fixed 9:14 box overflowed small screens and
    // pushed Save under the nav bar.
    flex: 1, minHeight: 200, borderRadius: radii.card, borderWidth: 1, backgroundColor: stageSurfaces.bg,
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  playBtn: { width: 60, height: 60, borderRadius: 30, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center' },
  duration: {
    position: 'absolute', bottom: 12, right: 14, fontFamily: fonts.semibold, fontSize: 13,
    color: 'rgba(255,255,255,0.9)', backgroundColor: 'rgba(0,0,0,0.4)', paddingHorizontal: 9, paddingVertical: 3,
    borderRadius: radii.sm,
  },
});
