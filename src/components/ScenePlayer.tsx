import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Pressable, Share } from 'react-native';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer, type AudioSource } from 'expo-audio';
import Icon from './Icon';
import { diag } from '../lib/diag';
import { nameCase } from '../lib/format';
import { useTheme } from '../ThemeContext';
import { fonts, material, mdShape, typo } from '../theme';
import { RIPPLE, RIPPLE_BORDERLESS, SectionTitle } from './Bits';

export interface PlayerClip { lineIndex: number; speaker: string; role: 'user' | 'ai'; text: string }

// The scene as performed, as text, for the share sheet ("Download script").
export function shareScript(title: string | undefined, clips: PlayerClip[]) {
  const header = title ? `${title}\n${'='.repeat(title.length)}\n\n` : '';
  const body = clips.map((c) => `${c.role === 'user' ? `${c.speaker} (You)` : c.speaker}: ${c.text}`).join('\n\n');
  void Share.share({ title: title || 'Reherza scene', message: `${header}${body}\n` });
}

// Plays a run's clips in performance order: from the account's private
// storage (Results) or from the phone (History → On this phone). One play
// control, then the transcript; tap any line to play from there.
export default function ScenePlayer<C extends PlayerClip>({ clips, sourceOf, full }: {
  clips: C[];
  sourceOf: (clip: C) => AudioSource | Promise<AudioSource>;
  full?: boolean;
}) {
  const { theme } = useTheme();
  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(false);
  // How far into the current clip, 0-1 (the progress bar).
  const [within, setWithin] = useState(0);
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
    setWithin(0);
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
        if (st.duration > 0) setWithin(Math.min(1, st.currentTime / st.duration));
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
  // iOS presses dim; Android ripples.
  const pressStyle = (base: object) => ({ pressed }: { pressed: boolean }) => [base, !material && pressed && { opacity: 0.6 }];

  // The play control and a bar through the scene's lines on a neutral card,
  // then the transcript with the line playing on Highlight Blue (iOS v7 08–09,
  // Android Material review 08–09). `full` shows every line; otherwise a
  // window of five follows the line playing.
  const n = clips.length;
  const start = full ? 0 : Math.max(0, Math.min(i - 1, n - 5));
  const shown = full ? clips : clips.slice(start, start + 5);
  return (
    <View style={{ gap: 12 }}>
      <SectionTitle title="Replay the scene" right={<Text style={[typo.bodyLarge, { color: theme.muted, fontVariant: ['tabular-nums'] }]}>{i + 1} / {n}</Text>} />
      <View style={[styles.mdPlayer, { backgroundColor: theme.surfaceAlt }]}>
        <Pressable onPress={() => void toggle()} android_ripple={RIPPLE_BORDERLESS} style={pressStyle(styles.mdPlay)} accessibilityRole="button" accessibilityLabel={playing ? 'Pause' : 'Play'}>
          <Icon name={playing ? 'pause' : 'play'} size={28} color={theme.accent} />
        </Pressable>
        <View style={{ flex: 1, gap: 8 }} accessible accessibilityRole="progressbar" accessibilityValue={{ min: 1, max: n, now: i + 1 }} accessibilityLabel="Scene progress">
          <View style={{ height: 4, borderRadius: 2, backgroundColor: material ? theme.accentSurface : theme.divider, overflow: 'hidden' }}>
            <View style={{ width: `${((i + within) / Math.max(1, n)) * 100}%`, height: '100%', backgroundColor: theme.accent }} />
          </View>
          <View style={styles.rowBetween}>
            <Text style={[typo.body, { color: theme.text }, !material && fonts.semibold]}>Line {i + 1}</Text>
            <Text style={[typo.body, { color: material ? theme.text : theme.muted }]}>{n} lines</Text>
          </View>
        </View>
      </View>
      <View style={{ gap: 4 }}>
        {shown.map((c, k) => {
          const at = start + k;
          return (
            <Pressable key={`${c.lineIndex}-${at}`} onPress={() => void playAt(at)} android_ripple={RIPPLE} accessibilityRole="button" accessibilityLabel={`${who(c)}: ${c.text}`} accessibilityState={{ selected: at === i }}
              style={pressStyle([styles.mdLine, at === i && { backgroundColor: theme.accentSurface }])}>
              <Text style={[material ? typo.rowTitle : [typo.small, fonts.semibold], { color: c.role === 'user' ? theme.accent : theme.muted }]}>{who(c)}</Text>
              <Text style={[material ? typo.bodyLarge : typo.body, { color: theme.text }]} numberOfLines={full ? undefined : 2}>{c.text}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  mdPlayer: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: mdShape.card, paddingVertical: 16, paddingLeft: 4, paddingRight: 20, overflow: 'hidden' },
  mdPlay: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  mdLine: { gap: 2, paddingVertical: 12, paddingHorizontal: 12, borderRadius: 12, overflow: 'hidden' },
});
