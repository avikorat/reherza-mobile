import React, { useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Share } from 'react-native';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer, type AudioSource } from 'expo-audio';
import { Feather } from '@expo/vector-icons';
import Card from './Card';
import { diag } from '../lib/diag';
import { useTheme } from '../ThemeContext';
import { fonts, radii, PRESS_OPACITY } from '../theme';

export interface PlayerClip { lineIndex: number; speaker: string; role: 'user' | 'ai'; text: string }

// Plays a run's clips in performance order: from the account's private
// storage (Results) or from the phone (History → On this phone).
export default function ScenePlayer<C extends PlayerClip>({ clips, sourceOf, title, note, onDelete }: {
  clips: C[];
  sourceOf: (clip: C) => AudioSource | Promise<AudioSource>;
  title?: string;
  note?: string;
  onDelete: () => void;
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

  const clipTag = (c: PlayerClip) => (c.role === 'user' ? 'You' : `${c.speaker} · AI`);

  return (
    <Card>
      <View style={styles.rowBetween}>
        <Text style={[styles.eyebrow, { color: theme.muted }]}>Replay the scene</Text>
        <Text style={{ fontFamily: fonts.semibold, fontSize: 12, color: theme.muted }}>{i + 1} / {clips.length}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 12 }}>
        <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => void toggle()} style={[styles.playBtn, { backgroundColor: theme.accent }]} accessibilityLabel={playing ? 'Pause' : 'Play'}>
          <Feather name={playing ? 'pause' : 'play'} size={20} color="#fff" style={playing ? undefined : { marginLeft: 3 }} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: clips[i].role === 'user' ? theme.tpYou : theme.tpPartner }}>{clipTag(clips[i])}</Text>
          <Text style={{ fontFamily: fonts.regular, fontSize: 12.5, color: theme.muted }} numberOfLines={2}>“{clips[i].text}”</Text>
        </View>
      </View>
      <View style={{ marginTop: 12, maxHeight: 200 }}>
        <ScrollView nestedScrollEnabled>
          {clips.map((c, n) => (
            <TouchableOpacity activeOpacity={PRESS_OPACITY} key={`${c.lineIndex}-${n}`} onPress={() => void playAt(n)} style={[styles.clipRow, n === i && { backgroundColor: theme.accentBg }]}>
              <Text style={{ fontFamily: fonts.bold, fontSize: 11, color: c.role === 'user' ? theme.tpYou : theme.tpPartner, width: 78 }} numberOfLines={1}>{clipTag(c)}</Text>
              <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: theme.text, flex: 1 }} numberOfLines={1}>{c.text}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>
      {note ? <Text style={{ fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: theme.muted, marginTop: 10 }}>{note}</Text> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
        <TouchableOpacity activeOpacity={PRESS_OPACITY}
          accessibilityRole="button"
          style={{ minHeight: 44, justifyContent: 'center' }}
          onPress={() => {
            // The web's buildScriptText: the scene as it was performed.
            const header = title ? `${title}\n${'='.repeat(title.length)}\n\n` : '';
            const body = clips.map((c) => `${c.role === 'user' ? `${c.speaker} (You)` : c.speaker}: ${c.text}`).join('\n\n');
            void Share.share({ title: title || 'Reherza scene', message: `${header}${body}\n` });
          }}
        >
          <Text style={{ fontFamily: fonts.semibold, fontSize: 12, color: theme.accent }}>📄 Download script</Text>
        </TouchableOpacity>
        <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={onDelete} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={{ fontFamily: fonts.semibold, fontSize: 12, color: theme.destructive }}>Delete recording</Text>
        </TouchableOpacity>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  eyebrow: { fontFamily: fonts.bold, fontSize: 11, letterSpacing: 1.4, textTransform: 'uppercase' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  playBtn: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  clipRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 8, borderRadius: radii.control },
});
