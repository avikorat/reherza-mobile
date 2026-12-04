import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Share } from 'react-native';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer, type AudioSource } from 'expo-audio';
import Icon from './Icon';
import Card from './Card';
import { diag } from '../lib/diag';
import { nameCase } from '../lib/format';
import { useTheme } from '../ThemeContext';
import { fonts, radii, PRESS_OPACITY } from '../theme';

export interface PlayerClip { lineIndex: number; speaker: string; role: 'user' | 'ai'; text: string }

// The scene as performed, as text, for the share sheet ("Download script").
export function shareScript(title: string | undefined, clips: PlayerClip[]) {
  const header = title ? `${title}\n${'='.repeat(title.length)}\n\n` : '';
  const body = clips.map((c) => `${c.role === 'user' ? `${c.speaker} (You)` : c.speaker}: ${c.text}`).join('\n\n');
  void Share.share({ title: title || 'Reherza scene', message: `${header}${body}\n` });
}

// Plays a run's clips in performance order: from the account's private
// storage (Results) or from the phone (History → On this phone). One play
// control, then the transcript; tap any line to play from there. `full` lets
// the transcript grow instead of scrolling inside the card.
export default function ScenePlayer<C extends PlayerClip>({ clips, sourceOf, full }: {
  clips: C[];
  sourceOf: (clip: C) => AudioSource | Promise<AudioSource>;
  full?: boolean;
}) {
  const { theme } = useTheme();
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  const player = useRef<AudioPlayer | null>(null);
  const iRef = useRef(0);
  // Bumped on every unload: a clip still loading when another is picked (or
  // the screen closes) never starts.
  const op = useRef(0);

  const unload = () => {
    op.current += 1;
    const p = player.current;
    player.current = null;
    if (p) { try { p.pause(); } catch {} try { p.remove(); } catch {} }
  };
  useEffect(() => unload, []);

  const playAt = async (n: number) => {
    unload();
    if (n >= clips.length) { setPlaying(false); setI(0); iRef.current = 0; return; }
    iRef.current = n;
    setI(n);
    setPlaying(true);
    const mine = op.current;
    try {
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
      const src = await sourceOf(clips[n]);
      if (mine !== op.current) return;
      const p = createAudioPlayer(src, { updateInterval: 250 });
      player.current = p;
      p.addListener('playbackStatusUpdate', (st) => {
        if (player.current !== p) return;
        if (st.error) diag('replay.failed', { line: clips[n].lineIndex, role: clips[n].role, stage: 'play', message: String(st.error) });
        if (st.didJustFinish || st.error) void playAt(iRef.current + 1);
      });
      p.play();
    } catch (e) {
      if (mine !== op.current) return;
      diag('replay.failed', { line: clips[n].lineIndex, role: clips[n].role, stage: 'load', message: e instanceof Error ? e.message : String(e) });
      void playAt(n + 1);
    }
  };

  const toggle = async () => {
    const p = player.current;
    if (!p) return playAt(i);
    if (p.playing) { p.pause(); setPlaying(false); }
    else { p.play(); setPlaying(true); }
  };

  const who = (c: PlayerClip) => (c.role === 'user' ? 'You' : `${nameCase(c.speaker)} · AI`);
  const whoColor = (c: PlayerClip) => (c.role === 'user' ? theme.accent : theme.muted);
  const rows = clips.map((c, n) => (
    <TouchableOpacity activeOpacity={PRESS_OPACITY} key={`${c.lineIndex}-${n}`} onPress={() => void playAt(n)} accessibilityRole="button" accessibilityLabel={`${who(c)}: ${c.text}`} accessibilityState={{ selected: n === i }} style={[styles.clipRow, n === i && { backgroundColor: theme.accentSurface }]}>
      <Text style={{ fontFamily: fonts.semibold, fontSize: 13, color: whoColor(c) }}>{who(c)}</Text>
      <Text style={{ fontFamily: fonts.regular, fontSize: 17, lineHeight: 23, color: theme.text }}>{c.text}</Text>
    </TouchableOpacity>
  ));

  return (
    <View style={{ gap: 10 }}>
      <View style={styles.rowBetween}>
        <Text style={[styles.section, { color: theme.text }]} accessibilityRole="header">Replay the scene</Text>
        <Text style={{ fontFamily: fonts.regular, fontSize: 15, color: theme.muted, fontVariant: ['tabular-nums'] }}>{i + 1} / {clips.length}</Text>
      </View>
      <Card padding={8}>
        <View style={[styles.now, { borderBottomColor: theme.divider }]}>
          <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => void toggle()} style={styles.playBtn} accessibilityRole="button" accessibilityLabel={playing ? 'Pause' : 'Play'}>
            <Icon name={playing ? 'pause' : 'play'} size={34} color={theme.accent} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 17, color: whoColor(clips[i]) }}>{who(clips[i])}</Text>
            <Text style={{ fontFamily: fonts.regular, fontSize: 15, color: theme.muted }} numberOfLines={1}>{clips[i].text}</Text>
          </View>
        </View>
        {full ? <View style={{ paddingTop: 6 }}>{rows}</View> : (
          <ScrollView nestedScrollEnabled style={{ maxHeight: 320 }} contentContainerStyle={{ paddingTop: 6 }}>{rows}</ScrollView>
        )}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  section: { fontFamily: fonts.semibold, fontSize: 20 },
  now: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 4, paddingBottom: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  playBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  clipRow: { gap: 2, paddingVertical: 8, paddingHorizontal: 10, borderRadius: radii.button },
});
