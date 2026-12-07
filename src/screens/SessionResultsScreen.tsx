import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import Icon from '../components/Icon';
import type { IconName } from '../components/icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen from '../components/Screen';
import ScenePlayer, { shareScript } from '../components/ScenePlayer';
import Card from '../components/Card';
import GradientButton from '../components/GradientButton';
import OutlineButton from '../components/OutlineButton';
import { MoreButton, NavBar, SectionTitle, TextButton } from '../components/Bits';
import { showMenu } from '../lib/menu';
import { useTheme } from '../ThemeContext';
import { Projects, Sessions, Storage, Usage, getToken } from '../api';
import { formatScriptTitle } from '../lib/format';
import { useToast } from '../components/Toast';
import { scoreFill, scoreLabel, scoreText } from '../lib/scoreColors';
import { DELIVERY_PARAMS, paramLabel, wordDiff } from '../lib/rehearsal';
import { fonts, radii, PRESS_OPACITY, material, md, mdShape, typo } from '../theme';
import type { LineResult, RecordingClip, RootStackParamList, Session, SessionCoaching, UsageInfo } from '../types';
import * as FileSystem from 'expo-file-system/legacy';
import type { AudioSource } from 'expo-audio';

type Props = NativeStackScreenProps<RootStackParamList, 'SessionResults'>;
type T = ReturnType<typeof useTheme>['theme'];

// A clip is downloaded, then played from the phone. Streamed from the API,
// iOS played the partner's MP3s but skipped your lines: the URL has no file
// extension, and a WAV (unlike an MP3) won't stream without byte-range
// support. A file named .wav plays whatever the server sends.
async function downloadClip(c: RecordingClip): Promise<AudioSource> {
  const ext = c.mimeType.includes('wav') ? 'wav' : c.mimeType.includes('mp4') ? 'm4a' : 'mp3';
  const to = `${FileSystem.cacheDirectory}replay-${c.objectPath.replace(/[^\w-]/g, '_')}.${ext}`;
  if ((await FileSystem.getInfoAsync(to)).exists) return { uri: to };
  const token = getToken();
  const res = await FileSystem.downloadAsync(Storage.objectUrl(c.objectPath), to, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
    .catch(async (e) => { await FileSystem.deleteAsync(to, { idempotent: true }); throw e; });
  if (res.status !== 200) {
    await FileSystem.deleteAsync(to, { idempotent: true });
    throw new Error(`download ${res.status}`);
  }
  return { uri: to };
}

// Results are read back from the server: the PATCH in the rehearsal room
// sends placeholders and the API computes every score, so this screen never
// trusts what the client had in memory.
export default function SessionResultsScreen({ navigation, route }: Props) {
  const { theme } = useTheme();
  const { projectId, sessionId } = route.params;
  const toast = useToast();
  const [session, setSession] = useState<Session | null>(null);
  const [projectTitle, setProjectTitle] = useState<string | undefined>(undefined);
  const [previous, setPrevious] = useState<Session | null>(null);
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const [coaching, setCoaching] = useState<SessionCoaching | null | 'pending'>(null);
  const [showAll, setShowAll] = useState(false);
  const [fullTranscript, setFullTranscript] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const [s, list, u] = await Promise.all([
          Sessions.get(projectId, sessionId),
          Sessions.list(projectId).catch(() => [] as Session[]),
          Usage.me().catch(() => null),
        ]);
        setSession(s);
        setUsage(u);
        Projects.get(projectId).then((p) => setProjectTitle(formatScriptTitle(p.title))).catch(() => {});
        // Delta is against the last scored, non-skipped session before this one.
        const mine = list.findIndex((x) => x.id === s.id);
        setPrevious(list.slice(mine + 1).find((x) => x.feedback?.confidenceScore != null && !x.feedback.analysisSkipped) ?? null);

        const fb = s.feedback;
        if (fb.sessionCoaching) setCoaching(fb.sessionCoaching);
        else if (!fb.analysisSkipped && fb.lines?.some((l) => l.delivery)) {
          setCoaching('pending');
          Sessions.coachSummary(projectId, sessionId).then(setCoaching).catch(() => setCoaching(null));
        }
      } catch (e) {
        toast({ title: "That session doesn't exist", description: 'Taking you back to your dashboard.' });
        navigation.reset({ index: 0, routes: [{ name: 'Main' }] });
      }
    })();
  }, [projectId, sessionId]);

  if (!session) {
    return (
      <Screen>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={theme.accent} size="large" />
        </View>
      </Screen>
    );
  }

  const fb = session.feedback;
  const score = fb.confidenceScore;
  const lines = fb.lines || [];
  const byIndex = new Map(lines.map((l) => [l.lineIndex, l]));
  const weak = (fb.weakLineIndices || []).map((i) => byIndex.get(i)).filter((l): l is LineResult => Boolean(l));

  // Why there is no score, in the web's priority order. These checks don't
  // depend on the score: the API stores 0 (not null) for a run with no
  // analysed lines, and presenting that 0 as a result was the bug.
  const nothingHeard = (fb.version ?? 0) >= 2 && !fb.analyzedLines;
  // A 0 with lines heard but no delivery analysis behind it: the coach never
  // reviewed the run (the analysis calls failed). Native-only; the web shows 0.
  const reviewed = (fb.deliveryMatrix?.analyzedCount ?? 0) > 0 || lines.some((l) => l.delivery);
  let noScore: 'declined' | 'budget' | 'limit' | 'noSpeech' | 'unreviewed' | null = null;
  if (fb.analysisSkippedReason === 'declined') noScore = 'declined';
  else if (fb.analysisSkippedReason === 'budget') noScore = 'budget';
  else if (fb.analysisSkipped) noScore = 'limit';
  else if (nothingHeard && usage?.exceeded) noScore = 'budget';
  else if (nothingHeard || score == null) noScore = 'noSpeech';
  else if (score === 0 && !reviewed && (fb.analyzedLines ?? 0) > 0) noScore = 'unreviewed';
  const delta = score != null && previous?.feedback.confidenceScore != null ? score - previous.feedback.confidenceScore : null;
  const matrix = fb.deliveryMatrix;
  // Older sessions: average the per-line emotion match / clarity (0-1 or 0-100).
  const legacy = (fb.lines ?? []).filter((l) => l.delivery && (l.delivery.emotionMatch != null || l.delivery.clarity != null));
  const pct = (v: number | undefined) => (v == null ? 0 : v <= 1 ? v * 100 : v);
  const voice = legacy.length
    ? {
        emotion: Math.round(legacy.reduce((n, l) => n + pct(l.delivery!.emotionMatch), 0) / legacy.length),
        clarity: Math.round(legacy.reduce((n, l) => n + pct(l.delivery!.clarity), 0) / legacy.length),
        notes: [...legacy.flatMap((l) => l.delivery!.pronunciationNotes ?? []).reduce((m, n) => m.set(n, (m.get(n) ?? 0) + 1), new Map<string, number>())]
          .sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n]) => n),
      }
    : null;
  const mins = Math.floor((fb.durationSeconds || 0) / 60);
  const secs = (fb.durationSeconds || 0) % 60;

  const stats = [
    { label: 'Lines done', value: `${fb.linesCompleted}/${fb.totalLines}` },
    { label: 'Completion', value: `${fb.scores?.completion ?? Math.round((fb.linesCompleted / Math.max(1, fb.totalLines)) * 100)}%` },
    { label: 'Redos', value: String(fb.redoCount ?? 0) },
    { label: 'Duration', value: `${mins}:${String(secs).padStart(2, '0')}` },
  ];

  const clips = fb.recording?.clips ?? [];
  const deleteRecording = () =>
    Alert.alert('Delete this recording?', 'The audio of this run is deleted from your account. Your score and notes stay, and the copy on this phone stays too.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () =>
          Sessions.deleteRecording(projectId, sessionId)
            .then(setSession)
            .catch((e) => Alert.alert('Could not delete recording', e instanceof Error ? e.message : 'Unknown error')),
      },
    ]);
  const menu = () =>
    showMenu([
      { label: 'Download script', onPress: () => shareScript(projectTitle, clips) },
      { label: 'Delete recording', destructive: true, onPress: deleteRecording },
    ]);
  // A tonal status surface, mint when the run was saved: Android tints the
  // text green, iOS (design review v7) keeps it navy.
  const status = (icon: IconName, title: string, sub: string, tone: string) => {
    const saved = icon === 'check';
    return (
      <View style={[styles.mdStatus, { backgroundColor: saved ? theme.successBg : theme.surfaceAlt }, !material && { padding: 14, gap: 10 }]}>
        <Icon name={icon} size={material ? 24 : 20} color={saved ? (material ? theme.success : theme.text) : tone} style={!material && { marginTop: 1 }} />
        <View style={{ flex: 1 }}>
          <Text style={[typo.rowTitle, { color: saved && material ? theme.success : theme.text }]}>{title}</Text>
          <Text style={[material ? md.body : typo.small, { color: saved && material ? theme.success : theme.muted, marginTop: 2 }]}>{sub}</Text>
        </View>
      </View>
    );
  };

  // Android: Material review; iOS: design review v7, screens 08 and 09.
  // Status, the summary figures, the replay, then everything the coach found,
  // and the next steps last.
  return (
    <Screen padded={false}>
      <NavBar title={material ? 'Results' : undefined} onBack={() => navigation.reset({ index: 0, routes: [{ name: 'Main' }] })} right={clips.length ? <MoreButton onPress={menu} /> : null} />

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 32, gap: 16 }}>
        <Text style={[typo.headline, { color: theme.text, marginTop: material ? 12 : 0 }]} accessibilityRole="header">Rehearsal complete</Text>

        {noScore === 'declined' ? (
          status('check', 'Rehearsal saved', 'Analysis skipped · No score', theme.accent)
        ) : noScore === 'budget' || noScore === 'limit' ? (
          <View style={{ gap: 8 }}>
            {status('lock', 'Rehearsal saved', `${noScore === 'limit' ? 'Analysis limit reached' : 'Monthly limit reached'} · No score. Delivery scoring is paused until your allowance renews.`, theme.warning)}
            <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => navigation.navigate('Billing')} accessibilityRole="link" style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' }}>
              <Text style={[styles.link, { color: theme.accent }]}>View usage</Text>
            </TouchableOpacity>
          </View>
        ) : noScore === 'unreviewed' ? (
          status('warning', "Your coach couldn't review this run", "Your lines were saved, but the delivery analysis didn't finish, so there's no score for this run. Rehearse again to get a full review.", theme.warning)
        ) : noScore === 'noSpeech' ? (
          status('mic', "We couldn't score this run", fb.notes || 'We didn’t catch any of your lines clearly enough to score. Try again a touch closer to the mic.', theme.muted)
        ) : (
          <Card style={{ alignItems: 'center' }}>
            <Text style={[styles.eyebrow, { color: theme.muted }]}>Overall score</Text>
            <ScoreRing theme={theme} score={score!} />
            <Text style={{ ...fonts.semibold, fontSize: 17, color: scoreText(theme, score!), marginTop: 6 }}>{scoreLabel(score!)}</Text>
            {delta != null ? (
              <Text style={{ ...fonts.medium, fontSize: 13, marginTop: 4, color: delta > 0 ? theme.success : delta < 0 ? theme.destructive : theme.muted }}>
                {delta > 0 ? `▲ ${delta} vs last session` : delta < 0 ? `▼ ${Math.abs(delta)} vs last session` : 'Same as last session'}
              </Text>
            ) : null}
            {coaching && coaching !== 'pending' && coaching.sceneScores ? (
              <View style={[styles.twoCol, { marginTop: 18 }]}>
                <SceneScore theme={theme} label="Emotional arc" value={coaching.sceneScores.emotionalArc} note={coaching.sceneScores.arcNote} />
                <SceneScore theme={theme} label="Character voice" value={coaching.sceneScores.characterConsistency} note={coaching.sceneScores.consistencyNote} />
              </View>
            ) : null}
          </Card>
        )}

        {/* A compact 2×2 grid of neutral tiles. */}
        <View>
          <SectionTitle title="Summary" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: material ? 12 : 10 }}>
            {stats.map((m) => (
              <View key={m.label} accessible accessibilityLabel={`${m.label}: ${m.value}`} style={[styles.mdTile, { backgroundColor: theme.surfaceAlt }, !material && { borderRadius: radii.tile, padding: 12 }]}>
                <Text style={[material ? md.headline : typo.titleLarge, { color: theme.text, fontVariant: ['tabular-nums'] }]} numberOfLines={1}>{m.value}</Text>
                <Text style={[material ? md.bodyLarge : typo.small, { color: theme.muted }]} numberOfLines={1}>{m.label}</Text>
              </View>
            ))}
          </View>
        </View>

        {clips.length ? (
          <View style={{ gap: 4 }}>
            <ScenePlayer clips={clips} sourceOf={downloadClip} full={fullTranscript} />
            <View style={styles.rowBetween}>
              <TextButton align="left" label={fullTranscript ? 'Show less' : 'View full transcript'} onPress={() => setFullTranscript((v) => !v)} />
              <TextButton align="right" label="Storage info" onPress={() => Alert.alert('Storage info', 'Saved recordings stay in your History until you delete them. Every run is also kept on this phone (History › On this device), so you can play it back offline.')} />
            </View>
          </View>
        ) : null}

        {matrix && matrix.analyzedCount > 0 ? (
          <Card>
            <Text style={[styles.eyebrow, { color: theme.muted }]}>Score matrix</Text>
            <Text style={[styles.body, { color: theme.muted, marginTop: 4, marginBottom: 6 }]}>
              Your delivery, scored across four areas of the craft: how you used your voice, what you played beneath the words, how the read served the character and scene, and how faithful you were to the script.
            </Text>
            {['Vocal', 'Emotional & Interpretive', 'Textual & Character', 'Technical'].map((cat) => {
              const params = DELIVERY_PARAMS.filter((p) => p.category === cat).map((p) => ({ ...p, value: matrix.parameters.find((m) => m.key === p.key)?.value ?? null }));
              return (
                <View key={cat} style={{ marginTop: 14 }}>
                  <Text style={[styles.eyebrow, { color: theme.muted }]}>{cat}</Text>
                  {params.map((p) => (
                    <View key={p.key} style={{ marginTop: 8 }}>
                      <View style={styles.rowBetween}>
                        <Text style={{ ...fonts.semibold, fontSize: 12.5, color: theme.text }}>{p.label}</Text>
                        <Text style={{ ...fonts.bold, fontSize: 12.5, color: p.value == null ? theme.muted : scoreText(theme, p.value) }}>{p.value == null ? 'Not assessed' : p.value}</Text>
                      </View>
                      <View style={[styles.bar, { backgroundColor: theme.surfaceAlt }]}>
                        <View style={{ width: `${p.value ?? 0}%`, height: '100%', backgroundColor: p.value == null ? 'transparent' : scoreFill(p.value), borderRadius: 4 }} />
                      </View>
                    </View>
                  ))}
                </View>
              );
            })}
          </Card>
        ) : null}

        {fb.coaching && (fb.analyzedLines ?? 0) > 0 ? (
          <Card>
            <Text style={[styles.h2, { color: theme.text }]}>Coach's notes</Text>
            {fb.coaching.summary ? <Text style={[styles.body, { color: theme.text }]}>{fb.coaching.summary}</Text> : null}
            {fb.coaching.strengths?.length ? (
              <View style={{ marginTop: 12 }}>
                <Text style={[styles.eyebrow, { color: theme.muted }]}>What's working</Text>
                {fb.coaching.strengths.map((s, i) => <Bullet key={i} theme={theme} icon="check" color={theme.success} text={s} />)}
              </View>
            ) : null}
            {fb.coaching.improvements?.length ? (
              <View style={{ marginTop: 12 }}>
                <Text style={[styles.eyebrow, { color: theme.muted }]}>Where to focus, and how</Text>
                {fb.coaching.improvements.map((s, i) => <Bullet key={i} theme={theme} icon="arrowRight" color={theme.warning} text={s} />)}
              </View>
            ) : null}
            {fb.coaching.practicePlan ? (
              <View style={[styles.box, { backgroundColor: theme.surfaceAlt }]}>
                <Text style={[styles.eyebrow, { color: theme.muted }]}>Your next practice</Text>
                <Text style={[styles.body, { color: theme.text, marginTop: 4 }]}>{fb.coaching.practicePlan}</Text>
              </View>
            ) : null}
          </Card>
        ) : null}

        {coaching === 'pending' ? (
          <Card style={{ alignItems: 'center' }}><ActivityIndicator color={theme.accent} /><Text style={[styles.body, { color: theme.muted, marginTop: 8 }]}>Your coach is reading the session…</Text></Card>
        ) : coaching ? (
          <Card>
            <Text style={[styles.h2, { color: theme.text }]}>Your coach's read on the session</Text>
            <Text style={[styles.body, { color: theme.text }]}>{coaching.summary}</Text>
            {coaching.focusAreas?.length ? (
              <Text style={{ ...fonts.bold, fontSize: 11, letterSpacing: 0.8, color: theme.warning, marginTop: 12 }}>DELIVERY FOCUS</Text>
            ) : null}
            {coaching.focusAreas?.map((f, i) => (
              <View key={i} style={[styles.box, { backgroundColor: theme.warningBg }]}>
                <Text style={{ ...fonts.bold, fontSize: 11, letterSpacing: 0.6, color: theme.warning }}>{paramLabel(f.area).toUpperCase()}</Text>
                <Text style={[styles.body, { color: theme.text, marginTop: 4 }]}>{f.note}</Text>
                <Text style={[styles.body, { color: theme.muted, marginTop: 4 }]}>Drill: {f.drill}</Text>
              </View>
            ))}
            {coaching.encouragement ? <Text style={[styles.body, { color: theme.muted, fontStyle: 'italic', marginTop: 10 }]}>{coaching.encouragement}</Text> : null}
          </Card>
        ) : null}

        {/* Sessions from before the score matrix carry only emotion match and
            clarity per line — the web's "Voice & emotion" card. */}
        {!noScore && !(matrix && matrix.analyzedCount > 0) && voice ? (
          <Card>
            <Text style={[styles.eyebrow, { color: theme.muted }]}>Voice & emotion</Text>
            <View style={{ flexDirection: 'row', marginTop: 12 }}>
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Text style={{ ...fonts.heavy, fontSize: 24, color: scoreText(theme, voice.emotion) }}>{voice.emotion}%</Text>
                <Text style={{ ...fonts.regular, fontSize: 12, color: theme.muted, marginTop: 2 }}>Emotion match</Text>
              </View>
              <View style={{ flex: 1, alignItems: 'center' }}>
                <Text style={{ ...fonts.heavy, fontSize: 24, color: theme.accent }}>{voice.clarity}</Text>
                <Text style={{ ...fonts.regular, fontSize: 12, color: theme.muted, marginTop: 2 }}>Clarity</Text>
              </View>
            </View>
            <Text style={[styles.body, { color: theme.muted, textAlign: 'center', marginTop: 8 }]}>How closely the feeling in your voice matched each line, and how clearly you articulated.</Text>
            {voice.notes.length ? (
              <View style={{ marginTop: 12 }}>
                <Text style={{ ...fonts.bold, fontSize: 11, letterSpacing: 0.8, color: theme.muted, marginBottom: 6 }}>PRONUNCIATION TO WATCH</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {voice.notes.map((n) => (
                    <Text key={n} style={{ ...fonts.medium, fontSize: 11.5, color: theme.warning, backgroundColor: theme.warningBg, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' }}>{n}</Text>
                  ))}
                </View>
              </View>
            ) : null}
          </Card>
        ) : null}

        {!noScore && !(matrix && matrix.analyzedCount > 0) && !coaching && fb.notes ? (
          <Card>
            <Text style={[styles.eyebrow, { color: theme.muted }]}>Feedback</Text>
            <Text style={[styles.body, { color: theme.text, marginTop: 8 }]}>{fb.notes}</Text>
          </Card>
        ) : null}

        {weak.length ? (
          <View style={{ gap: 10 }}>
            <Text style={[styles.h2, { color: theme.text }]}>Lines to revisit</Text>
            {weak.map((l) => <LineCard key={l.lineIndex} theme={theme} line={l} />)}
            <OutlineButton icon="redo" label="Redo weak lines" onPress={() => navigation.replace('RehearsalRoom', { id: projectId, focus: fb.weakLineIndices })} />
          </View>
        ) : null}

        {lines.length ? (
          <View style={{ gap: 10 }}>
            <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => setShowAll((v) => !v)} style={styles.rowBetween}>
              <Text style={[styles.h2, { color: theme.text }]}>All lines ({lines.length})</Text>
              <Icon name={showAll ? 'up' : 'down'} size={16} color={theme.muted} />
            </TouchableOpacity>
            {showAll ? lines.map((l) => <LineCard key={l.lineIndex} theme={theme} line={l} />) : null}
          </View>
        ) : null}

        {material ? (
          // Android: Rehearse again, then View script | Dashboard side by side.
          <View style={{ gap: 12, marginTop: 24 }}>
            <GradientButton label="Rehearse again" onPress={() => navigation.replace('RehearsalRoom', { id: projectId })} />
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <OutlineButton flex label="View script" onPress={() => navigation.replace('ScriptDetail', { id: projectId })} />
              <OutlineButton flex label="Dashboard" onPress={() => navigation.reset({ index: 0, routes: [{ name: 'Main' }] })} />
            </View>
          </View>
        ) : (
          // iOS: Rehearse again, View script full width, Dashboard as a link.
          <View style={{ gap: 10, marginTop: 6 }}>
            <GradientButton label="Rehearse again" onPress={() => navigation.replace('RehearsalRoom', { id: projectId })} />
            <OutlineButton label="View script" onPress={() => navigation.replace('ScriptDetail', { id: projectId })} />
            <TextButton label="Dashboard" onPress={() => navigation.reset({ index: 0, routes: [{ name: 'Main' }] })} />
          </View>
        )}
      </ScrollView>
    </Screen>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────

function ScoreRing({ theme, score }: { theme: T; score: number }) {
  const r = 50, c = 2 * Math.PI * r;
  return (
    <View style={{ width: 120, height: 120, alignItems: 'center', justifyContent: 'center', marginTop: 10 }}>
      <Svg width={120} height={120} style={StyleSheet.absoluteFill}>
        <Circle cx={60} cy={60} r={r} stroke={theme.surfaceAlt} strokeWidth={8} fill="none" />
        <Circle
          cx={60} cy={60} r={r} stroke={scoreFill(score)} strokeWidth={8} fill="none" strokeLinecap="round"
          strokeDasharray={`${c} ${c}`} strokeDashoffset={c * (1 - Math.min(100, Math.max(0, score)) / 100)}
          transform="rotate(-90 60 60)"
        />
      </Svg>
      <Text style={{ ...fonts.heavy, fontSize: 34, letterSpacing: -1, color: scoreText(theme, score) }}>{score}</Text>
    </View>
  );
}

function SceneScore({ theme, label, value, note }: { theme: T; label: string; value: number | null; note: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={[styles.eyebrow, { color: theme.muted }]}>{label}</Text>
      <Text style={{ ...fonts.heavy, fontSize: 22, color: value == null ? theme.muted : scoreText(theme, value), marginTop: 2 }}>{value ?? '—'}</Text>
      <Text style={{ ...fonts.regular, fontSize: 12, color: theme.muted, lineHeight: 17 }}>{value == null ? 'Not assessed' : note}</Text>
    </View>
  );
}

function Bullet({ theme, icon, color, text }: { theme: T; icon: IconName; color: string; text: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
      <Icon name={icon} size={14} color={color} style={{ marginTop: 4 }} />
      <Text style={[styles.body, { color: theme.text, flex: 1, marginTop: 0 }]}>{text}</Text>
    </View>
  );
}

function LineCard({ theme, line }: { theme: T; line: LineResult }) {
  const d = line.delivery;
  const headline = d?.overall ?? (d?.emotionMatch != null ? Math.round(d.emotionMatch * 100) : null);
  const diff = line.analyzed ? wordDiff(line.expected, line.spoken) : null;
  const clean = diff && diff.words.every((w) => w.status === 'matched') && !diff.extras.length;
  const scores = d?.scores ? DELIVERY_PARAMS.map((p) => ({ ...p, value: d.scores![p.key] })).filter((p) => p.value != null) : [];
  return (
    <Card padding={14}>
      <View style={[styles.rowBetween, { alignItems: 'flex-start', gap: 10 }]}>
        <Text style={{ ...fonts.medium, fontSize: 14.5, color: theme.text, lineHeight: 21, flex: 1 }}>“{line.expected}”</Text>
        <Text style={{ ...fonts.heavy, fontSize: 18, color: headline == null ? theme.muted : scoreText(theme, headline) }}>
          {headline == null ? (line.analyzed ? '' : 'no audio') : headline}
        </Text>
      </View>
      {diff ? (
        <View style={{ marginTop: 10 }}>
          <Text style={[styles.eyebrow, { color: theme.muted }]}>Word match</Text>
          {clean ? (
            <Text style={[styles.body, { color: theme.success }]}>Clean delivery, nailed it.</Text>
          ) : (
            <Text style={[styles.body, { color: theme.text }]}>
              {diff.words.map((w, i) => (
                <Text key={i}>
                  {w.status === 'matched' ? <Text style={{ color: theme.success }}>{w.text}</Text>
                    : w.status === 'changed' ? <><Text style={{ color: theme.warning, textDecorationLine: 'line-through' }}>{w.text}</Text><Text style={{ color: theme.warning }}> {w.spoken}</Text></>
                    : <Text style={{ color: theme.destructive, textDecorationLine: 'line-through' }}>{w.text}</Text>}
                  {' '}
                </Text>
              ))}
              {diff.extras.map((x, i) => <Text key={`x${i}`} style={{ color: theme.destructive, fontStyle: 'italic' }}>+{x} </Text>)}
            </Text>
          )}
        </View>
      ) : null}
      {d ? (
        <View style={{ marginTop: 10, gap: 6 }}>
          {d.strengths?.map((s, i) => <Bullet key={`s${i}`} theme={theme} icon="check" color={theme.success} text={s} />)}
          {d.improvements?.map((imp, i) => (
            <View key={`i${i}`} style={{ marginTop: 4 }}>
              <Text style={{ ...fonts.bold, fontSize: 11, letterSpacing: 0.6, color: theme.warning }}>{paramLabel(imp.area).toUpperCase()}</Text>
              <Text style={[styles.body, { color: theme.text, marginTop: 2 }]}>{imp.note}</Text>
              <Text style={[styles.body, { color: theme.muted, marginTop: 2 }]}>Try: {imp.tryThis}</Text>
            </View>
          ))}
          {d.retakeFocus ? (
            <View style={[styles.box, { backgroundColor: theme.accentBg }]}>
              <Text style={{ ...fonts.bold, fontSize: 12, color: theme.accent }}>Next take: <Text style={{ ...fonts.regular, color: theme.text }}>{d.retakeFocus}</Text></Text>
            </View>
          ) : null}
          {d.coachNote ? <Text style={[styles.body, { color: theme.muted, fontStyle: 'italic' }]}>{d.coachNote}</Text> : null}
          {d.deliveredEmotion ? <Text style={{ ...fonts.semibold, fontSize: 12, color: theme.muted }}>Emotion: {d.deliveredEmotion} vs {d.intendedEmotion}</Text> : null}
          {scores.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
              {scores.map((p) => (
                <View key={p.key} style={[styles.chip, { backgroundColor: theme.surfaceAlt }]}>
                  <Text style={{ ...fonts.semibold, fontSize: 11, color: theme.muted }}>{p.short} </Text>
                  <Text style={{ ...fonts.bold, fontSize: 11, color: scoreText(theme, p.value!) }}>{p.value}</Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  eyebrow: { ...fonts.semibold, fontSize: 13 },
  h2: { ...fonts.semibold, fontSize: 17 },
  body: { ...fonts.regular, fontSize: 15, lineHeight: 21, marginTop: 6 },
  link: { ...fonts.medium, fontSize: 15 },
  twoCol: { flexDirection: 'row', gap: 14, alignSelf: 'stretch' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  bar: { height: 8, borderRadius: 4, overflow: 'hidden', marginTop: 5 },
  box: { borderRadius: radii.tile, padding: 12, marginTop: 12 },
  chip: { flexDirection: 'row', borderRadius: radii.pill, paddingHorizontal: 9, paddingVertical: 4 },
  mdStatus: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', borderRadius: mdShape.card, padding: 16 },
  mdTile: { flexBasis: '47%', flexGrow: 1, borderRadius: mdShape.card, padding: 16, gap: 2 },
});
