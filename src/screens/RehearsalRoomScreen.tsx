import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Alert, Animated, Easing, AppState, Modal, ScrollView } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Icon from '../components/Icon';
import type { IconName } from '../components/icons';
import * as Crypto from 'expo-crypto';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import Screen from '../components/Screen';
import Waveform from '../components/Waveform';
import GradientButton from '../components/GradientButton';
import { BackButton, IconButton, IconTile, ListRow, NavBar, ProgressBar } from '../components/Bits';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatScriptTitle, nameCase } from '../lib/format';
import { useTheme } from '../ThemeContext';
import { useToast } from '../components/Toast';
import { useAuth } from '../AuthContext';
import {
  ApiError, Projects, Sessions, Speech, Storage, Tts, Usage, Voices, myCharacters, playableLines, scriptTextOf,
  type AnalyzeDeliveryBody, type PrepBatch,
} from '../api';
import { micPermission, putFile, type MicPermission, type RecordedAudio } from '../lib/audio';
import { clipIdOf, isOffline, localClips, mimeOfFile, saveClip, useOffline } from '../lib/offline';
import { fileUri, saveRehearsal, updateRecording, type ClipInput } from '../lib/recordings';
import { FALLBACK_VOICE } from '../lib/sceneSync';
import { closeEngine, configureSession, playClip, prepareClip as preloadClip, startMic, stopPlayback, type ClipEnd, type MicHandle } from '../lib/engine';
import { levelWindow } from '../lib/pcm';
import { pickLocalEngine, releaseLocalStt, startLocalSession, type LocalSpeechSession } from '../lib/localStt';
import * as FileSystem from 'expo-file-system/legacy';
import { askMicrophone, openSettingsForPermission, useOnForeground } from '../lib/permissions';
import { useReduceMotion } from '../lib/motion';
import {
  buildSequence, clip, estimateDuration, expectedMs, findRedoStep, followProgress, hasBeat, LineTurn, newLevelGate, PATIENT_MS,
  sceneWindow, ttsContext,
} from '../lib/rehearsal';
import { ensureSpeechPermission, startSpeechSession, type SpeechSession } from '../lib/speech';
import SpokenLine, { createSpokenStore } from '../components/SpokenLine';
import DiagSheet from '../components/DiagSheet';
import { diag, newRunId } from '../lib/diag';
import { fonts, radii, palette, buttonSpacing, brandGradient, brandGradientLocations, gradientStart, gradientEnd, PRESS_OPACITY, controlPill, material, md, mdShape, typo } from '../theme';
import type { LineResult, PlayableLine, Project, RecordingClip, RootStackParamList, SessionFeedback, TranscriptResult, UsageInfo } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'RehearsalRoom'>;

type Phase = 'idle' | 'loading' | 'speaking' | 'my-turn' | 'paused' | 'error' | 'saving';

const DEMO_EMAIL = 'demo@reherza.com';

interface AiClip { uri: string | null; mimeType: string; mock: boolean }
interface Capture {
  durationMs: number;
  longPauses: number;
  timeToFirstSpeechMs: number;
  audio: RecordedAudio | null;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function pool<T>(items: T[], size: number, fn: (item: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    })
  );
}

// The live rehearsal room — a native port of the web's RehearsalRoom turn
// engine. The partner's lines are voiced from a warmed TTS cache; your lines
// are recorded with live metering and end on their own once speech
// recognition has heard them through (Android 13+, iOS), or on trailing
// silence where recognition isn't available;
// transcription runs behind the next line; the pass is scored server-side
// after an analysis-credit check, then the session is saved and opened.
export default function RehearsalRoomScreen({ navigation, route }: Props) {
  const { theme } = useTheme();
  const { user } = useAuth();
  const projectId = route.params.id;
  const focus = route.params.focus;

  // ── Scene data ──
  const [project, setProject] = useState<Project | null>(null);
  const [lines, setLines] = useState<PlayableLine[]>([]);
  const [seq, setSeq] = useState<number[]>([]);
  const voiceMap = useRef<Record<string, string>>({});
  const usageRef = useRef<UsageInfo | null>(null);

  // ── Machine ──
  const [phase, setPhase] = useState<Phase>('idle');
  const phaseRef = useRef<Phase>('idle');
  const [step, setStep] = useState(0);
  const stepRef = useRef(0);
  const [redoCount, setRedoCount] = useState(0);
  const redoRef = useRef(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // ── Start gate ──
  const [creditsChecked, setCreditsChecked] = useState(false);
  const [blocked, setBlocked] = useState<{ message: string; billingLocked?: boolean } | null>(null);
  const [micState, setMicState] = useState<MicPermission>('undetermined');
  const micRef = useRef<MicPermission>('undetermined');
  const [prep, setPrep] = useState<{ done: number; total: number } | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  // No connection: the partner plays the voices saved on the phone, nothing is
  // transcribed or analysed, and the run is kept on the phone only.
  const offlineNow = useOffline();
  const offlineRef = useRef(false);
  const clipStore = useRef(new Map<string, string>());

  // ── Your turn ──
  const [listening, setListening] = useState(false);
  // Mic level for the meter: an Animated.Value, so 10 updates a second move
  // the bar without re-rendering the room.
  const level = useRef(new Animated.Value(0)).current;
  const [deviceLoss, setDeviceLoss] = useState<string | null>(null);
  const [diagOpen, setDiagOpen] = useState(false);
  // Word-by-word recognition runs beside the m4a recorder: it only decides
  // when the line ends and drives the highlight; scoring still uses the m4a.
  const speechOkRef = useRef(false);
  const spoken = useRef(createSpokenStore()).current;

  // ── Saving ──
  const [saveStatus, setSaveStatus] = useState<{ text: string; done?: number; total?: number }>({ text: '' });

  // ── Refs the async engine reads ──
  const epochRef = useRef(0);
  const aliveRef = useRef(true);
  const advancingRef = useRef(false);
  const sessionIdRef = useRef<string | null>(null);
  const startTimeRef = useRef(0);
  const prefetched = useRef(new Map<number, Promise<AiClip>>());
  const played = useRef(new Set<number>());
  const captures = useRef(new Map<number, Capture>());
  const pendingTranscripts = useRef(new Map<number, Promise<TranscriptResult | null>>());
  const pendingCapture = useRef<Promise<void> | null>(null);
  // Resolves the moment the user line's mic + recognizer are released — which
  // is all the partner's line needs before it can start. The rest of the
  // capture (encoding the clip, kicking off transcription) runs after this, so
  // it no longer sits between the actor finishing and the partner replying.
  const pendingRelease = useRef<Promise<void>>(Promise.resolve());
  // The current turn (level + words → done) and the room's noise floor,
  // learned across the run.
  const turnRef = useRef<LineTurn>(new LineTurn('', 0, PATIENT_MS, { current: newLevelGate() }));
  const gate = useRef(newLevelGate());
  const recordStartAt = useRef(0);
  const words = useRef<{ heard: boolean; stop: () => Promise<void> }>({ heard: false, stop: () => Promise.resolve() });
  // The line's mic capture (engine).
  const micHandle = useRef<MicHandle | null>(null);
  const runIdRef = useRef(newRunId());
  const linesRef = useRef<PlayableLine[]>([]);
  const seqRef = useRef<number[]>([]);

  const setPhaseBoth = (p: Phase) => { phaseRef.current = p; setPhase(p); };
  const setStepBoth = (s: number) => { stepRef.current = s; setStep(s); };
  const setMic = (p: MicPermission) => { micRef.current = p; setMicState(p); };
  const setRedo = (n: number) => { redoRef.current = n; setRedoCount(n); };
  const showToast = useToast();
  const limitShown = useRef(false);
  const mockShown = useRef(false);
  const toast = (text: string) => { setNotice(text); setTimeout(() => setNotice((n) => (n === text ? null : n)), 4500); };

  // Line-card entry animation (the web's fadeSlideUp, 0.3 s).
  const enter = useRef(new Animated.Value(0)).current;
  const reduceMotion = useReduceMotion();
  useEffect(() => {
    if (reduceMotion) { enter.setValue(1); return; }
    enter.setValue(0);
    Animated.timing(enter, { toValue: 1, duration: 300, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [step, phase === 'idle', enter, reduceMotion]);

  // Keep the screen on from Start through the save.
  const awake = phase !== 'idle' || prep != null || countdown != null;
  useEffect(() => {
    if (!awake) return;
    void activateKeepAwakeAsync();
    return () => { deactivateKeepAwake(); };
  }, [awake]);

  // ── Load the scene, then run the credit preflight ──
  useEffect(() => {
    aliveRef.current = true;
    void (async () => {
      try {
        const p = await Projects.get(projectId);
        if (!aliveRef.current) return;
        const ls = playableLines(p);
        if (!ls.length || !myCharacters(p).length) {
          Alert.alert('Set up this script first', 'Pick the character you are playing before rehearsing.', [
            { text: 'OK', onPress: () => navigation.replace('ScriptDetail', { id: projectId }) },
          ]);
          return;
        }
        const [assigns, usage, perm] = await Promise.all([
          Voices.forProject(projectId).catch(() => []),
          Usage.me().catch(() => null),
          micPermission(),
        ]);
        for (const a of assigns) voiceMap.current[a.speaker] = a.voiceId;
        usageRef.current = usage;
        const sq = buildSequence(ls, focus);
        linesRef.current = ls;
        seqRef.current = sq;
        if (!aliveRef.current) return;
        setProject(p);
        setLines(ls);
        setSeq(sq);
        setMic(perm);

        const batch = prepBatch(p, ls, sq);
        if (batch.lines.length) {
          const pre = await Tts.preflight(batch);
          if (!aliveRef.current) return;
          if (!pre.allowed) {
            setBlocked({ message: pre.error || "You're out of voice credits for this scene.", billingLocked: pre.billingLocked });
          }
        }
        setCreditsChecked(true);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          showToast({ title: "That script doesn't exist", description: 'Taking you back to your dashboard.' });
          navigation.reset({ index: 0, routes: [{ name: 'Main' }] });
          return;
        }
        Alert.alert('Could not open the room', e instanceof Error ? e.message : 'Unknown error', [
          { text: 'OK', onPress: () => navigation.goBack() },
        ]);
      }
    })();
    return () => {
      aliveRef.current = false;
      epochRef.current += 1;
      stopPlayback();
      stopWords();
      void endRunSpeech();
      void runLocal.current?.stop();
      runLocal.current = null;
      void releaseLocalStt();
      void micHandle.current?.stop();
      micHandle.current = null;
      void closeEngine();
    };
  }, [projectId]);

  const prepBatch = (p: Project, ls: PlayableLine[], sq: number[]): PrepBatch => ({
    profile: 'enhanced',
    sceneTitle: p.title,
    projectId: p.id,
    lines: sq
      .map((_, s) => s)
      .filter((s) => !ls[sq[s]].mine)
      .map((s) => ({ ...ttsContext(ls, sq, s), voiceId: voiceMap.current[ls[sq[s]].speaker] || FALLBACK_VOICE })),
  });

  // ── TTS cache: one promise per line index, evicted on failure ──
  const getAi = (s: number): Promise<AiClip> => {
    const ls = linesRef.current, sq = seqRef.current;
    const idx = sq[s];
    const hit = prefetched.current.get(idx);
    if (hit) return hit;
    const p = (async (): Promise<AiClip> => {
      const line = ls[idx];
      // Keyed by what's voiced (voice, words, delivery): an edited line or a
      // new voice never replays the old file.
      const voiceId = voiceMap.current[line.speaker] || FALLBACK_VOICE;
      const id = clipIdOf(line, voiceId);
      const saved = clipStore.current.get(id);
      if (saved) return { uri: saved, mimeType: mimeOfFile(saved), mock: false };
      // Offline and never saved: a silent read.
      if (offlineRef.current) return { uri: null, mimeType: '', mock: true };
      const res = await Tts.speak({
        ...ttsContext(ls, sq, s),
        voiceId: voiceMap.current[line.speaker] || FALLBACK_VOICE,
        profile: 'enhanced',
        sceneTitle: project?.title,
        projectId,
      });
      const uri = res.mock ? null : await saveClip(id, res.audioBase64, res.mimeType);
      if (uri) clipStore.current.set(id, uri);
      if (res.mock && !mockShown.current) { mockShown.current = true; showToast({ title: 'Your scene partner is silent', description: 'The server sent placeholder audio instead of real voices (no voice key is set up on it), so those lines run as silent reads.', variant: 'destructive' }); }
      return { uri, mimeType: res.mimeType, mock: Boolean(res.mock) };
    })();
    prefetched.current.set(idx, p);
    p.catch(() => prefetched.current.delete(idx));
    return p;
  };

  // ── Start ──
  const handleStart = async () => {
    if (!project || !creditsChecked || blocked || phaseRef.current !== 'idle') return;
    // A refused mic doesn't block the scene: the run continues in manual mode
    // (Done Speaking only), exactly as the start card's notice promises.
    // Sent to Settings instead, the scene waits: it would otherwise start
    // while they're there, in manual mode, whatever they choose.
    const mic = await askMicrophone();
    if (mic === 'settings') return;
    setMic(mic);
    configureSession('rehearsal');
    // With the on-device models downloaded: our own recognizer
    // (Vosk for English, Whisper otherwise) for the run, fed only from your
    // lines' mic capture.
    // Otherwise the phone's recognizer, as before.
    void runLocal.current?.stop();
    runLocal.current = null;
    const plan = micRef.current === 'granted' ? await pickLocalEngine(linesRef.current.filter((l) => l.mine).map((l) => l.text)) : null;
    if (plan) {
      runLocal.current = startLocalSession(plan, {
        tag: { run: runIdRef.current },
        onFatal: () => { const l = runLocal.current; runLocal.current = null; void l?.stop(); onRunSpeechFatal.current(); },
      });
    }
    speechOkRef.current = !runLocal.current && micRef.current === 'granted' && (await ensureSpeechPermission());
    diag('stt.mode', { run: runIdRef.current, mode: runLocal.current ? plan?.engine ?? 'local' : speechOkRef.current ? 'device' : 'level-only' });

    played.current.clear();
    captures.current.clear();
    pendingTranscripts.current.clear();
    setRedo(0);

    const ls = linesRef.current, sq = seqRef.current;
    const aiSteps = sq.map((_, s) => s).filter((s) => !ls[sq[s]].mine);
    // Voices already saved on the phone play from there: nothing to prepare
    // for them, online or off.
    clipStore.current = await localClips();
    // A previous run's silent reads (offline then) are not reused.
    prefetched.current.clear();
    const missing = aiSteps.filter((s) => {
      const l = ls[sq[s]];
      return !clipStore.current.has(clipIdOf(l, voiceMap.current[l.speaker] || FALLBACK_VOICE));
    });
    let offline = await isOffline();
    offlineRef.current = offline;
    if (missing.length && !offline) {
      setPrep({ done: 0, total: aiSteps.length });
      const batch = prepBatch(project, ls, sq);
      try {
        // The web's prepare loop (Tts.prepare): wait until the server has
        // the whole batch, so the fetches below are all cache hits.
        const r = await Tts.prepare(batch, ({ ready, total }) => {
          if (aliveRef.current && total) setPrep({ done: Math.round((ready / total) * aiSteps.length), total: aiSteps.length });
        });
        if (!aliveRef.current) return;
        diag('tts.prepare.ready', { run: runIdRef.current, total: r.total, generated: r.generated, cached: r.cached, withheld: r.withheld });
        if (r.withheld) {
          const n = r.withheld;
          showToast({ title: "Some lines won't be voiced", description: `${n} edited ${n === 1 ? 'line' : 'lines'} can't get a new voice while you're out of credits. ${n === 1 ? 'It' : 'They'}'ll play as a silent read.` });
        }
        // Hydrate the local cache — all server-side hits now, 3 at a time.
        let done = 0;
        const refused: ApiError[] = [];
        await pool(aiSteps, 3, async (s) => {
          try {
            await getAi(s);
          } catch (e) {
            if (!(e instanceof ApiError && e.status === 402)) throw e;
            refused.push(e);
            diag('tts.fetch.refused', { run: runIdRef.current, line: sq[s], code: (e.body as { code?: string } | null)?.code ?? '' });
            prefetched.current.set(sq[s], Promise.resolve({ uri: null, mimeType: '', mock: true }));
          }
          done += 1;
          if (aliveRef.current) setPrep({ done, total: aiSteps.length });
        });
        if (!aliveRef.current) return;
        // Refused beyond the edited lines the server already said it withheld:
        // never start a silent scene without saying why.
        if (refused.length > (r.withheld ?? 0)) {
          const message = refused[0].message || "You're out of credits, so your scene partner's lines can't be voiced.";
          if (refused.length >= missing.length) {
            // Not one missing line can be voiced: block, as an out-of-credits prepare does.
            prefetched.current.clear();
            setPrep(null);
            setBlocked({ message, billingLocked: (refused[0].body as { billingLocked?: boolean } | null)?.billingLocked });
            return;
          }
          limitShown.current = true;
          showToast({ title: 'AI voice paused', description: `${refused.length} partner ${refused.length === 1 ? 'line' : 'lines'} will play as a silent read. ${message}`, variant: 'destructive' });
        }
      } catch (e) {
        if (!aliveRef.current) return;
        setPrep(null);
        const body = e instanceof ApiError ? (e.body as { code?: string; error?: string; billingLocked?: boolean } | null) : null;
        // A request that got no answer on a phone that is online is a dropped
        // request, not offline: running on saved voices then played every new
        // partner line as a silent read.
        const deviceOffline = e instanceof ApiError && e.status === 0 && (await isOffline());
        diag('tts.prepare.failed', { run: runIdRef.current, status: e instanceof ApiError ? e.status : -1, code: body?.code, deviceOffline, message: e instanceof Error ? e.message : String(e) });
        if (deviceOffline) {
          // The phone has no connection: run on what's saved on the phone.
          offline = true;
        } else if ((e instanceof ApiError && e.status === 402) || body?.code === 'insufficient_voice_allowance') {
          // Out of credits: block with the server's own wording (trial accounts
          // get their contact-your-administrator message from it).
          setBlocked({
            message: body?.error || (e instanceof Error && e.message) || "You're out of voice credits for this scene.",
            billingLocked: body?.billingLocked,
          });
        } else {
          // Anything else is transient. Say so and leave Start Scene tappable —
          // blocking here is what left users stuck with no way to retry.
          // The real reason (the server's wording, or "Request failed (409)"),
          // so a failure on a tester's phone can be read off the screen.
          const why = e instanceof Error && e.message ? e.message : '';
          showToast({ title: 'AI voices could not be prepared', description: `${why}${why && !/[.!?]$/.test(why) ? '.' : ''} Tap Start Scene to try again.`.trim(), variant: 'destructive' });
        }
        if (!offline) return;
      }
      setPrep(null);
    }

    sessionIdRef.current = null;
    if (!offline) {
      try {
        const s = await Sessions.create(projectId);
        sessionIdRef.current = s.id;
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 0)) {
          Alert.alert('Could not start a session', e instanceof Error ? e.message : 'Unknown error');
          return;
        }
        offline = true;
      }
    }
    offlineRef.current = offline;
    if (offline) {
      const n = missing.filter((s) => !prefetched.current.has(sq[s])).length;
      showToast(n
        ? { title: 'Rehearsing offline', description: `${n} partner ${n === 1 ? 'line isn’t' : 'lines aren’t'} saved on this phone yet and will play as silent reads. This run stays on your phone and isn't analyzed.` }
        : { title: 'Rehearsing offline', description: "This run stays on your phone and isn't analyzed." });
    }

    // The recognizer warms up during the count-in, so your first line is
    // followed from its first word.
    ensureRunSpeech();
    for (const n of [3, 2, 1]) {
      if (!aliveRef.current) return;
      setCountdown(n);
      await sleep(1000);
    }
    setCountdown(null);
    startTimeRef.current = Date.now();
    void processStep(0);
  };

  // ── The turn engine ──
  const processStep = async (s: number) => {
    const epoch = ++epochRef.current;
    const ls = linesRef.current, sq = seqRef.current;
    if (s >= sq.length) { void saveAndNavigate(); return; }
    setStepBoth(s);
    setErrorMsg(null);
    const line = ls[sq[s]];
    if (line.mine) return runUserTurn(s, epoch);

    setPhaseBoth('loading');
    let ai: AiClip;
    try {
      ai = await getAi(s);
    } catch (e) {
      if (epoch !== epochRef.current) return;
      if (e instanceof ApiError && e.status === 402) {
        // Once per run, as on the web; the scene keeps going on cached audio.
        if (!limitShown.current) {
          limitShown.current = true;
          showToast({ title: 'AI voice paused', description: e.message || 'Monthly usage limit reached.', variant: 'destructive' });
        }
        ai = { uri: null, mimeType: '', mock: true };
      } else {
        setErrorMsg(e instanceof Error ? e.message : 'Voice generation failed. Please try again shortly.');
        setPhaseBoth('error');
        return;
      }
    }
    // The partner speaks once your last line's mic + recognizer are released
    // (a recognizer still closing can take audio focus). It waits only for
    // that release, not for the clip to be encoded and sent for transcription.
    await pendingRelease.current;
    if (epoch !== epochRef.current) return;
    const tag = { run: runIdRef.current, line: sq[s] };
    let end: ClipEnd;
    if (ai.uri) {
      // Stays "loading" until sound is actually playing.
      end = await playClip(ai.uri, () => { if (epoch === epochRef.current) setPhaseBoth('speaking'); }, tag);
    } else {
      setPhaseBoth('speaking');
      await sleep(estimateDuration(line.text));
      end = 'ended';
    }
    if (epoch !== epochRef.current) return;
    // A call or another app took the audio: pause on this line, as Pause does.
    if (end === 'interrupted') { void handlePause(); return; }
    // It never played after retries: not counted as spoken. The error card
    // offers Try again (replays this line) and Skip line.
    if (end !== 'ended') {
      setErrorMsg('Your partner’s line didn’t play on this device. Try again, or skip it to carry on.');
      setPhaseBoth('error');
      return;
    }
    played.current.add(sq[s]);
    void processStep(s + 1);
  };

  const runUserTurn = async (s: number, epoch: number) => {
    const ls = linesRef.current, sq = seqRef.current;
    setPhaseBoth('my-turn');
    if (s + 1 < sq.length && !ls[sq[s + 1]].mine) getAi(s + 1).then((ai) => { if (ai.uri) preloadClip(ai.uri); }, () => {});
    const lineObj = ls[sq[s]];
    const text = lineObj.text;
    const turn = new LineTurn(text, expectedMs(text), PATIENT_MS, gate, { cueAfter: lineObj.cueAfter, beat: hasBeat(lineObj) });
    turnRef.current = turn;
    level.setValue(0);
    spoken.set(0);
    if (micRef.current !== 'granted') return; // manual mode: Done only
    // The previous line's recorder and recognizer must be fully closed first
    // (two lines of yours in a row): a second recorder started while the
    // first is stopping fails as "mic in use" on Android.
    await pendingCapture.current;
    if (epoch !== epochRef.current) return;
    const tag = { run: runIdRef.current, line: sq[s] };
    // "Listening" only once the recorder is running and, with recognition,
    // the recognizer is ready too (or has had 2 s to get there).
    let recReady = false;
    const localStt = runLocal.current;
    let sttReady = !speechOkRef.current && !localStt;
    const ready = () => { if (recReady && sttReady && epoch === epochRef.current) setListening(true); };
    // Recognition starts first, alongside the recorder rather than after it,
    // so the follower hears the first words too.
    if (localStt || speechOkRef.current) {
      startWords(text, turn, epoch, tag, () => { sttReady = true; ready(); });
      setTimeout(() => { sttReady = true; ready(); }, 2000);
    }
    // One capture per line: its frames give the loudness (endpointing and the
    // meter), and it writes the m4a scoring needs.
    const feed = levelWindow(50, (db, now) => {
      if (epoch !== epochRef.current || phaseRef.current !== 'my-turn') return;
      level.setValue(Math.min(1, Math.max(0, (db + 60) / 60)));
      if (turn.level(db, now, localStt?.vad)) void handleDone();
    });
    try {
      micHandle.current = await startMic((frame, rate) => {
        if (epoch !== epochRef.current) return;
        localStt?.pushFrame(frame, rate);
        feed(frame, rate, Date.now());
      }, `line-${runIdRef.current}-${sq[s]}-${Date.now()}`);
      if (epoch !== epochRef.current) { void micHandle.current.stop(); micHandle.current = null; return; }
      recordStartAt.current = Date.now();
      diag('mic.recording', tag);
      recReady = true;
      ready();
    } catch (err) {
      diag('mic.failed', { ...tag, message: err instanceof Error ? err.message : String(err) });
      if (epoch === epochRef.current) onDeviceLoss('in-use');
    }
  };

  // Recognition only feeds the turn its words: how much of the line has been
  // said decides how much silence ends it, as on the web. The recorder's meter
  // stays the clock for silence either way.
  // One on-device recognizer for the run, as in Self-Tape: no warm-up at the
  // top of each of your lines. It starts with the count-in, runs while the
  // scene runs (each line reads only what was heard after it began), and stops
  // whenever the scene halts — pause, redo, back, restart, leaving the app,
  // the end of the run — to start again on your next line.
  const runSpeech = useRef<SpeechSession | null>(null);
  // The run's on-device session (Android, model ready), when used instead.
  const runLocal = useRef<LocalSpeechSession | null>(null);
  const onRunSpeechFatal = useRef<() => void>(() => {});
  const ensureRunSpeech = () => {
    if (!speechOkRef.current || runSpeech.current) return runSpeech.current;
    runSpeech.current = startSpeechSession({
      vocabulary: linesRef.current.filter((l) => l.mine).map((l) => l.text),
      iosMode: 'default',
      tag: { run: runIdRef.current },
      onFatal: () => { runSpeech.current = null; speechOkRef.current = false; onRunSpeechFatal.current(); },
    });
    return runSpeech.current;
  };
  const endRunSpeech = () => {
    const ss = runSpeech.current;
    runSpeech.current = null;
    return ss ? ss.stop() : Promise.resolve();
  };

  const startWords = (text: string, turn: LineTurn, epoch: number, tag: Record<string, string | number>, onReady: () => void) => {
    const live = () => epoch === epochRef.current && phaseRef.current === 'my-turn';
    const w: typeof words.current = { heard: false, stop: () => Promise.resolve() };
    words.current = w;
    const onTranscript = (t: string) => {
      if (!live()) return;
      if (t) w.heard = true;
      const cued = turn.transcript(t);
      spoken.set(followProgress(text, t, spoken.get()));
      // A [CUE] reached: the partner comes in now, without waiting for silence.
      if (cued) { diag('line.cue', tag); void handleDone(); }
    };
    const ss = runLocal.current ?? ensureRunSpeech();
    if (!ss) { onReady(); return; }
    diag('stt.line', tag);
    onRunSpeechFatal.current = () => { if (live()) { turn.speechLost(); onReady(); } };
    ss.beginLine({ expected: text, onReady, onTranscript });
    w.stop = () => { ss.endLine(); onRunSpeechFatal.current = () => {}; return Promise.resolve(); };
  };
  /** Resolves once the recognizer has fully ended. */
  const stopWords = () => {
    const stopping = words.current.stop();
    words.current = { heard: false, stop: () => Promise.resolve() };
    return stopping;
  };

  // Stop the mic and hand the clip to transcription without blocking the reply.
  const captureUserLine = async (idx: number, release: () => void = () => {}) => {
    const e = turnRef.current.ep;
    // Recognition heard words but the recorder delivered no signal at all:
    // this device silences one of two concurrent mic captures, so the m4a
    // scoring needs is empty. Recognition steps aside for the rest of the run.
    if (words.current.heard && !turnRef.current.hadSignal) { speechOkRef.current = false; void endRunSpeech(); }
    diag('line.completed', { run: runIdRef.current, line: idx, heardWords: words.current.heard, hadSignal: turnRef.current.hadSignal, ...turnRef.current.stats() });
    // The recorder is released before this resolves (the partner's audio and
    // the next line's mic wait on it). The recognizer gets at most 250 ms: the
    // next recognizer waits for its full teardown on its own, and waiting the
    // whole teardown here held the partner's line back by up to a second.
    const mic = micHandle.current;
    micHandle.current = null;
    const [file] = await Promise.all([mic ? mic.stop().catch(() => null) : null, Promise.race([stopWords(), sleep(250)])]);
    // Mic + recognizer are now free: let the partner's line start immediately.
    // Encoding and transcription below no longer block it.
    release();
    setListening(false);
    level.setValue(0);
    let audio: RecordedAudio | null = null;
    if (file && file.bytes >= 3000) {
      try {
        // The bytes are only needed for transcription and analysis, never offline.
        const base64 = offlineRef.current ? '' : await FileSystem.readAsStringAsync(file.uri, { encoding: FileSystem.EncodingType.Base64 });
        audio = { ...file, base64, mimeType: mimeOfFile(file.uri) }; // m4a, or the WAV backup
      } catch (err) {
        diag('mic.file_unreadable', { run: runIdRef.current, line: idx, message: err instanceof Error ? err.message : String(err) });
      }
    }
    captures.current.set(idx, {
      durationMs: e.firstSpeechAt != null && e.lastSpeechAt != null ? e.lastSpeechAt - e.firstSpeechAt : 0,
      longPauses: e.longPauses,
      timeToFirstSpeechMs: e.firstSpeechAt != null ? Math.max(0, e.firstSpeechAt - recordStartAt.current) : 0,
      audio,
    });
    if (audio && !offlineRef.current) {
      // `idx` is the line's place in this room's list; the server knows it by
      // its place in the script (lineIndex) and its words as written there.
      const line = linesRef.current[idx];
      pendingTranscripts.current.set(
        idx,
        Speech.transcribe({
          audioBase64: audio.base64,
          mimeType: audio.mimeType,
          sessionId: sessionIdRef.current ?? undefined,
          lineIndex: line.lineIndex,
          expected: scriptTextOf(line),
        }).then((t) => {
          diag('transcribe.done', { run: runIdRef.current, line: idx, type: audio!.mimeType, bytes: file!.bytes, words: t?.transcript?.trim() ? t.transcript.trim().split(/\s+/).length : 0, confidence: t?.confidence, attested: !!t?.attestation });
          return t;
        }).catch((err) => {
          diag('transcribe.failed', { run: runIdRef.current, line: idx, status: err instanceof ApiError ? err.status : -1, message: err instanceof Error ? err.message : String(err) });
          showToast({ title: 'Transcription failed', description: "We couldn't transcribe that line, redo it to try again.", variant: 'destructive' });
          return null;
        })
      );
    }
  };

  const handleDone = async () => {
    if (phaseRef.current !== 'my-turn' || advancingRef.current) return;
    advancingRef.current = true;
    const idx = seqRef.current[stepRef.current];
    let release = () => {};
    pendingRelease.current = new Promise<void>((r) => { release = r; });
    pendingCapture.current = captureUserLine(idx, release).finally(release);
    played.current.add(idx);
    void processStep(stepRef.current + 1);
    advancingRef.current = false;
  };

  // ── Controls ──
  const halt = async () => {
    epochRef.current += 1;
    const released = Promise.all([stopWords(), endRunSpeech()]);
    stopPlayback();
    await released;
    await pendingCapture.current;
    const mic = micHandle.current;
    micHandle.current = null;
    await mic?.stop().catch(() => null);
    setListening(false);
    level.setValue(0);
  };

  const handlePause = async () => {
    if (!['speaking', 'loading', 'my-turn'].includes(phaseRef.current)) return;
    await halt();
    setPhaseBoth('paused');
  };

  // Leaving the app mid-scene: the OS pauses the partner's audio (whose clip
  // would then never finish) and cuts the mic, so the scene pauses as if
  // Pause had been tapped; Resume picks the line up again.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => { if (st === 'background') void handlePause(); });
    return () => sub.remove();
  }, []);
  // Back from Settings: the mic as it is now, so the start card and your next
  // line use it without reopening the room.
  useOnForeground(() => { void micPermission().then(setMic); });

  const handleResume = () => {
    if (phaseRef.current !== 'paused') return;
    void processStep(stepRef.current);
  };

  const discard = (from: number, to: number) => {
    for (let s = from; s <= to; s++) {
      const idx = seqRef.current[s];
      captures.current.delete(idx);
      pendingTranscripts.current.delete(idx);
      played.current.delete(idx);
    }
  };

  const handleRedo = async () => {
    if (!['speaking', 'loading', 'my-turn', 'paused'].includes(phaseRef.current)) return;
    await halt();
    const target = findRedoStep(seqRef.current, linesRef.current, stepRef.current);
    discard(target, stepRef.current);
    setRedo(redoRef.current + 1);
    void processStep(target);
  };

  const handleBack = async () => {
    if (phaseRef.current === 'idle' || stepRef.current === 0) return;
    await halt();
    const target = stepRef.current - 1;
    discard(target, stepRef.current);
    void processStep(target);
  };

  const handleRestart = async () => {
    if (phaseRef.current === 'idle') return;
    await halt();
    played.current.clear();
    captures.current.clear();
    pendingTranscripts.current.clear();
    setRedo(0);
    setStepBoth(0);
    setPhaseBoth('idle');
  };

  const handleEnd = async () => {
    if (phaseRef.current === 'my-turn') {
      pendingCapture.current = captureUserLine(seqRef.current[stepRef.current]);
    }
    void saveAndNavigate();
  };

  // Mid-run, leaving asks first, whether by the Back button, Android back or
  // a swipe; saving (which opens the results) and the idle room pass through.
  const leaving = useRef(false);
  useEffect(() => navigation.addListener('beforeRemove', (e) => {
    if (leaving.current || phaseRef.current === 'idle' || phaseRef.current === 'saving') return;
    e.preventDefault();
    Alert.alert('Leave the rehearsal?', 'This run will not be saved.', [
      { text: 'Stay', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => { leaving.current = true; navigation.dispatch(e.data.action); } },
    ]);
  }), [navigation]);
  const handleExit = () => navigation.goBack();

  const onDeviceLoss = (why: 'in-use' | 'denied') => {
    void handlePause();
    setDeviceLoss(why === 'denied' ? 'Your mic is switched off for Reherza' : 'Something else is using your mic');
  };

  const retryMic = async () => {
    const perm = await askMicrophone();
    if (perm === 'settings') return; // this card stays; one tap once back
    setMic(perm);
    if (perm === 'granted') { setDeviceLoss(null); handleResume(); }
    else setDeviceLoss('Your mic is switched off for Reherza');
  };

  // ── Finish: transcripts → analysis gate → clips → PATCH → results ──
  const saveAndNavigate = async () => {
    if (phaseRef.current === 'saving') return;
    setPhaseBoth('saving');
    setSaveStatus({ text: 'Wrapping up your session…' });
    await halt();
    const ls = linesRef.current;

    // Every run is kept on the phone first, online or not, so it can be played
    // back from History → On this phone whatever happens after.
    setSaveStatus({ text: 'Saving your recording…' });
    const order = seqRef.current.filter((idx) => played.current.has(idx));
    const inputs: ClipInput[] = [];
    for (const idx of order) {
      const line = ls[idx];
      const uri = line.mine ? captures.current.get(idx)?.audio?.uri : (await prefetched.current.get(idx)?.catch(() => null))?.uri;
      if (uri) inputs.push({ lineIndex: idx, speaker: line.speaker, role: line.mine ? 'user' : 'ai', text: line.text, uri, mimeType: mimeOfFile(uri) });
    }
    const kept = await saveRehearsal(
      { projectId, title: project?.title ?? '', durationSeconds: Math.round((Date.now() - startTimeRef.current) / 1000), offline: offlineRef.current },
      inputs
    ).catch(() => null);
    diag('rehearsal.kept', { run: runIdRef.current, kept: !!kept, user: inputs.filter((c) => c.role === 'user').length, ai: inputs.filter((c) => c.role === 'ai').length, userLines: order.filter((i) => ls[i].mine).length });
    // Where each clip is now: your lines were moved in.
    const clipUri = new Map(inputs.map((c) => [c.lineIndex, c.uri]));
    kept?.clips?.forEach((c) => clipUri.set(c.lineIndex, fileUri(kept, c.file)));
    if (offlineRef.current) {
      showToast(kept ? { title: 'Saved on this phone', description: "Runs recorded offline aren't analyzed." } : { title: 'Nothing was recorded in this run' });
      if (kept) navigation.replace('DeviceRecordings', { open: kept.id });
      else navigation.goBack();
      return;
    }

    const transcripts = new Map<number, TranscriptResult | null>();
    await Promise.all([...pendingTranscripts.current].map(async ([idx, p]) => transcripts.set(idx, await p)));

    const analyses: LineResult[] = [...played.current]
      .filter((idx) => ls[idx].mine)
      .sort((a, b) => a - b)
      .map((idx) => {
        const c = captures.current.get(idx);
        const t = transcripts.get(idx);
        return {
          lineIndex: idx, speaker: ls[idx].speaker, expected: ls[idx].text,
          spoken: (t?.transcript ?? '').trim(), confidence: typeof t?.confidence === 'number' ? Math.max(0, Math.min(1, t.confidence)) : 0, transcriptAttestation: t?.attestation,
          durationMs: c?.durationMs ?? 0, longPauses: c?.longPauses ?? 0, timeToFirstSpeechMs: c?.timeToFirstSpeechMs ?? 0,
          analyzed: Boolean(t?.transcript?.trim()),
          accuracy: 0, missingWords: [], extraWords: [], repeatedWords: [], changedWords: [], fillerWords: [], fillerCount: 0, wpm: 0, lowConfidenceWords: [], issues: [],
        };
      });

    // Analysis-credit gate.
    const candidates = analyses.filter((a) => a.analyzed && captures.current.get(a.lineIndex)?.audio);
    let skipped: SessionFeedback['analysisSkippedReason'] | undefined;
    const usage = await Usage.me().catch(() => usageRef.current);
    const costExhausted = Boolean(usage?.exceeded || usage?.charsExceeded);
    if (usage?.analysesExceeded) skipped = 'limit';
    else if (costExhausted && !candidates.length) skipped = 'budget';
    else if (candidates.length && usage && usage.analysisLimit !== null) {
      setSaveStatus({ text: 'One moment…' });
      if (!(await confirmAnalysis(usage))) skipped = 'declined';
    }

    if (!skipped && candidates.length) {
      const analysisId = Crypto.randomUUID();
      let limitHit = false;
      // One pass over `list`; returns the lines whose analysis failed for a
      // reason other than the credit limit (network, timeout, server error).
      const analyse = async (list: LineResult[]) => {
        const failed: LineResult[] = [];
        let done = 0;
        setSaveStatus({ text: 'Your coach is reviewing your delivery…', done, total: list.length });
        await pool(list, 3, async (a) => {
          if (limitHit) return;
          const line = ls[a.lineIndex];
          const audio = captures.current.get(a.lineIndex)!.audio!;
          // Like the web: a measurement we don't have is omitted, never sent as
          // 0 — an asrConfidence of 0 reads as "unintelligible" and sinks the score.
          const body: AnalyzeDeliveryBody = {
            audioBase64: audio.base64, mimeType: audio.mimeType, analysisId,
            sessionId: sessionIdRef.current ?? undefined, projectId, lineIndex: line.lineIndex,
            expected: scriptTextOf(line), speaker: line.speaker, sceneTitle: clip(project?.title, 600),
            emotion: line.emotion, intensity: line.intensity, action: clip(line.action, 600), deliveryNote: clip(line.deliveryNote, 600),
            contextBefore: sceneWindow(ls, a.lineIndex, -1), contextAfter: sceneWindow(ls, a.lineIndex, 1),
            measured: {
              transcript: a.spoken || undefined, asrConfidence: a.confidence || undefined,
              durationMs: a.durationMs ? Math.min(a.durationMs, 3_600_000) : undefined,
              longPauses: a.longPauses ? Math.min(a.longPauses, 100) : undefined,
              timeToFirstSpeechMs: a.timeToFirstSpeechMs ? Math.min(a.timeToFirstSpeechMs, 600_000) : undefined,
            },
          };
          try {
            a.delivery = await Speech.analyzeDelivery(body);
            diag('analysis.done', { run: runIdRef.current, line: a.lineIndex, overall: a.delivery?.overall, scored: !!a.delivery?.scores, attested: !!a.delivery?.attestation });
          } catch (e) {
            diag('analysis.failed', { run: runIdRef.current, line: a.lineIndex, status: e instanceof ApiError ? e.status : -1, message: e instanceof Error ? e.message.slice(0, 160) : String(e) });
            if (e instanceof ApiError && e.status === 402) limitHit = true;
            else failed.push(a);
          }
          done += 1;
          setSaveStatus({ text: 'Your coach is reviewing your delivery…', done, total: list.length });
        });
        return failed;
      };
      // A failed analysis used to be dropped silently, saving the run with no
      // delivery data — which the results page then showed as a score of 0.
      // Retries share the analysisId, so the pass still costs one credit.
      let pending = candidates;
      for (;;) {
        const failed = await analyse(pending);
        if (limitHit || !failed.length || !aliveRef.current) break;
        const retry = await new Promise<boolean>((resolve) =>
          Alert.alert(
            failed.length === pending.length ? "Your coach couldn't review this run" : `${failed.length} ${failed.length === 1 ? 'line' : 'lines'} couldn't be reviewed`,
            "This is usually a connection problem. Try again, or save the run without scoring those lines.",
            [
              { text: 'Save without', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Try again', onPress: () => resolve(true) },
            ],
            { cancelable: false }
          )
        );
        if (!retry) break;
        pending = failed;
      }
      if (limitHit) skipped = 'limit';
    }

    const feedback: SessionFeedback = {
      linesCompleted: played.current.size,
      totalLines: ls.length,
      redoCount: redoRef.current,
      durationSeconds: Math.round((Date.now() - startTimeRef.current) / 1000),
      confidenceScore: null,
      notes: '',
      version: 4,
      analyzedLines: analyses.filter((a) => a.analyzed).length,
      // Numbered as the script numbers them, which the server checks each
      // line's transcript and analysis against; mismatched, it discards them.
      lines: analyses.map((a) => ({ ...a, lineIndex: ls[a.lineIndex].lineIndex })),
      weakLineIndices: [],
      analysisSkipped: Boolean(skipped),
      analysisSkippedReason: skipped,
    };

    // Upload the performed clips so the results page can replay the scene.
    if (user?.email !== DEMO_EMAIL) {
      setSaveStatus({ text: 'Saving your recording…' });
      const clips: RecordingClip[] = [];
      await pool(order, 4, async (idx) => {
        const line = ls[idx];
        const uri = clipUri.get(idx);
        if (!uri) return;
        try {
          const info = await FileSystem.getInfoAsync(uri);
          const bytes = info.exists ? info.size ?? 0 : 0;
          const contentType = mimeOfFile(uri);
          const ext = contentType.includes('wav') ? 'wav' : contentType.includes('mp4') ? 'm4a' : 'mp3';
          const ticket = await Storage.requestUploadUrl(`line-${line.lineIndex}-${line.mine ? 'user' : 'ai'}.${ext}`, bytes, contentType);
          if (await putFile(ticket.uploadURL, uri, ticket.metadata?.contentType ?? contentType)) {
            clips.push({ lineIndex: line.lineIndex, speaker: line.speaker, role: line.mine ? 'user' : 'ai', text: line.text, objectPath: ticket.objectPath, mimeType: contentType });
          } else diag('clip.upload_failed', { run: runIdRef.current, line: idx, mine: line.mine, bytes, type: contentType });
        } catch (err) {
          // A dropped clip is not worth failing the save.
          diag('clip.upload_failed', { run: runIdRef.current, line: idx, mine: line.mine, message: err instanceof Error ? err.message : String(err) });
        }
      });
      diag('rehearsal.uploaded', { run: runIdRef.current, user: clips.filter((c) => c.role === 'user').length, ai: clips.filter((c) => c.role === 'ai').length });
      if (clips.length) feedback.recording = { clips: clips.sort((a, b) => a.lineIndex - b.lineIndex) };
    }

    setSaveStatus({ text: 'Wrapping up your session…' });
    const sid = sessionIdRef.current;
    try {
      if (!sid) throw new Error('No session');
      diag('rehearsal.feedback', { run: runIdRef.current, mine: analyses.length, withAudio: analyses.filter((a) => captures.current.get(a.lineIndex)?.audio).length, transcribed: feedback.analyzedLines ?? 0, candidates: candidates.length, delivered: analyses.filter((a) => a.delivery).length, skipped: skipped ?? '' });
      const saved = await Sessions.update(projectId, sid, { completedLines: feedback.linesCompleted, redoCount: redoRef.current, duration: feedback.durationSeconds, feedback });
      diag('session.saved', { run: runIdRef.current, analyzedLines: saved?.feedback?.analyzedLines, score: saved?.feedback?.confidenceScore, notes: saved?.feedback?.confidenceScore == null && saved?.feedback?.notes ? saved.feedback.notes.slice(0, 120) : undefined });
      if (kept) await updateRecording(kept, { sessionId: sid }).catch(() => {});
      navigation.replace('SessionResults', { projectId, sessionId: sid });
    } catch (e) {
      Alert.alert('Could not save the session', `${e instanceof Error ? e.message : 'Unknown error'}${kept ? '\n\nThe recording is kept on this phone, under History › On this device.' : ''}`, [
        { text: 'OK', onPress: () => navigation.reset({ index: 0, routes: [{ name: 'Main' }] }) },
      ]);
    }
  };

  const confirmAnalysis = async (usage: UsageInfo): Promise<boolean> => {
    const price = await Projects.analysisPrice(projectId).catch(() => null);
    const left = usage.analysisLimit != null ? ` You have ${Math.max(0, usage.analysisLimit - usage.analysesUsed)} left this month.` : '';
    let body = `This scores your delivery and generates coaching.${left}`;
    let cta = 'Analyze';
    if (price && price.milli > 0) {
      const credits = price.milli / 1000;
      body = `This uses ${credits} credit${credits === 1 ? '' : 's'} to score your delivery and generate coaching.${left}`;
      cta = `Use ${credits} & analyze`;
    } else if (price && price.milli === 0) {
      body = price.analysesUsed > 0
        ? 'This analysis is free — delivery scoring and coaching feedback at no credit cost.'
        : 'Your first analysis for this script is free — delivery scoring and coaching feedback at no credit cost.';
      cta = 'Analyze for free';
    }
    return new Promise((resolve) =>
      Alert.alert('Analyze this rehearsal?', body, [
        { text: 'Skip analysis', style: 'cancel', onPress: () => resolve(false) },
        { text: cta, onPress: () => resolve(true) },
      ], { cancelable: false })
    );
  };

  // ── Render ────────────────────────────────────────────────────────────
  if (!project || !lines.length) {
    return (
      <Screen>
        <View style={styles.center}>
          <ActivityIndicator color={theme.accent} size="large" />
          <Text style={[styles.loadingText, { color: theme.muted }]}>Setting the stage…</Text>
        </View>
      </Screen>
    );
  }

  const chars = myCharacters(project);
  const isFocus = Boolean(focus?.length) && seq.length < lines.length;
  const line = lines[seq[step]];
  const prev = step > 0 ? lines[seq[step - 1]] : null;
  const next = step + 1 < seq.length ? lines[seq[step + 1]] : null;
  const idle = phase === 'idle';
  const running = ['speaking', 'loading', 'my-turn'].includes(phase);
  const manual = micState !== 'granted';
  const usage = usageRef.current;
  const overLimit = Boolean(usage?.exceeded || usage?.charsExceeded);

  // Before the scene starts, a plain page under the nav bar: the title once,
  // your role and the scene's length, the opening-speaker and microphone
  // disclosure, the script, one start action (Android: Material review, 13;
  // iOS: design review v7, 13).
  const startIdle = idle && countdown == null;

  return (
    <Screen padded={false}>
      {startIdle ? (
        <NavBar title={material ? 'Rehearsal' : undefined} onBack={handleExit} />
      ) : (
      <>
      {/* Header */}
      <View style={styles.header}>
        <BackButton onPress={handleExit} />
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Text style={{ ...fonts.semibold, fontSize: 12, color: theme.muted }} numberOfLines={1}>{project.title}</Text>
          <Text style={{ ...fonts.bold, fontSize: 13, color: theme.text }}>
            {chars.join(' & ')} · {isFocus ? `${seq.length} focus lines` : `${seq.length} lines`}
          </Text>
        </View>
        <TouchableOpacity activeOpacity={PRESS_OPACITY}
          onPress={() => void handleEnd()}
          disabled={idle || phase === 'saving'}
          style={[styles.endBtn, { borderColor: theme.border, backgroundColor: theme.surface, opacity: idle ? 0 : 1 }]}
        >
          <Text style={{ ...fonts.bold, fontSize: 12, color: theme.text }}>End session</Text>
        </TouchableOpacity>
      </View>

      {isFocus && !idle ? (
        <View style={[styles.focusBanner, { backgroundColor: theme.warningBg }]}>
          <Text style={{ ...fonts.semibold, fontSize: 12, color: theme.warning }}>
            Focus mode · rehearsing your {focus!.length} weak line{focus!.length === 1 ? '' : 's'}
          </Text>
        </View>
      ) : null}

      <View style={{ paddingHorizontal: 24, marginTop: 6 }}>
        <ProgressBar progress={idle ? 0 : step / seq.length} height={3} track={theme.divider} />
      </View>
      </>
      )}

      {startIdle ? (
        <StartPage
          theme={theme}
          title={formatScriptTitle(project.title)}
          chars={chars}
          count={seq.length}
          isFocus={isFocus}
          ready={creditsChecked}
          blocked={blocked}
          manual={micState === 'denied'}
          micState={micState}
          overLimit={overLimit}
          offline={offlineNow}
          lines={seq.map((n) => lines[n]).filter(Boolean)}
          onStart={() => void handleStart()}
          onUpgrade={() => navigation.navigate('Billing')}
          onOpenSettings={() => void openSettingsForPermission('microphone')}
        />
      ) : null}

      {/* Stage */}
      <View style={[styles.stage, startIdle && { display: 'none' }]}>
        {countdown != null || idle ? null : (
          <>
            {prev ? (
              <View style={{ opacity: 0.3, alignItems: 'center', marginBottom: 14 }}>
                <Text style={[styles.eyebrow, { color: theme.muted }]}>{prev.speaker}</Text>
                <Text style={{ ...fonts.regular, fontStyle: 'italic', fontSize: 13, color: theme.text }} numberOfLines={1}>“{prev.text}”</Text>
              </View>
            ) : null}

            <StatusPill theme={theme} phase={phase} speaker={line.speaker} listening={listening} />

            <Animated.View
              style={[
                styles.lineCard,
                {
                  backgroundColor: line.mine ? theme.accentSurface : theme.surface,
                  // Opaque borders only: Android paints a translucent border
                  // colour across the whole padding box.
                  borderColor: line.mine && phase === 'my-turn' ? theme.accent : theme.border,
                  opacity: enter,
                  transform: [{ translateY: enter.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }],
                },
              ]}
            >
              <Text style={[styles.speakerLabel, { color: line.mine ? theme.tpYou : theme.muted }]}>
                {line.speaker}{line.mine ? <Text style={{ opacity: 0.6 }}>  ·  You</Text> : null}
              </Text>
              <Text style={[styles.lineText, { color: theme.text }]}>
                “{line.mine && phase === 'my-turn' ? <SpokenLine text={line.text} store={spoken} heardColor={theme.tpSpoken} /> : line.text}”
              </Text>
              {phase === 'loading' ? (
                <View style={{ marginTop: 18 }}><Waveform color={theme.muted} bars={5} /></View>
              ) : null}
              {phase === 'my-turn' ? (
                <View style={[styles.speechPanel, { borderTopColor: theme.border }]}>
                  <View style={[styles.meterTrack, { backgroundColor: theme.surfaceAlt }]}>
                    <Animated.View style={[styles.meterFill, { width: level.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }), backgroundColor: theme.tpYou }]} />
                  </View>
                  <Text style={{ ...fonts.regular, fontStyle: 'italic', fontSize: 12, color: theme.muted }}>
                    {manual ? "Manual mode, speech isn't being captured for this line." : listening ? 'Recording, speak your line, then pause.' : 'Getting ready…'}
                  </Text>
                </View>
              ) : null}
            </Animated.View>

            {next && phase !== 'paused' ? (
              <Text style={{ ...fonts.regular, fontStyle: 'italic', fontSize: 12.5, color: theme.muted, opacity: 0.6, marginTop: 14, textAlign: 'center' }} numberOfLines={1}>
                Up next · {next.speaker}{next.mine ? ' (You)' : ''} — “{next.text}”
              </Text>
            ) : null}
            {/* Long-press opens the audio diagnostics (for testers). */}
            <Text onLongPress={() => setDiagOpen(true)} style={{ ...fonts.semibold, fontSize: 11, color: theme.muted, opacity: 0.6, marginTop: 8 }}>
              {step + 1} / {seq.length}
            </Text>
            {notice ? (
              <View style={[styles.toast, { backgroundColor: theme.warningBg }]}>
                <Text style={{ ...fonts.semibold, fontSize: 12, color: theme.warning, textAlign: 'center' }}>{notice}</Text>
              </View>
            ) : null}
          </>
        )}
      </View>

      {/* Action zone */}
      {!idle ? (
        <View style={{ paddingHorizontal: 24, gap: 10 }}>
          {phase === 'my-turn' ? (
            <>
              {manual ? (
                <Text style={[styles.hint, { color: theme.warning }]}>Mic access is off, so auto-advance is off. Deliver your line, then tap Done Speaking.</Text>
              ) : null}
              <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => void handleDone()}>
                <LinearGradient colors={brandGradient} locations={brandGradientLocations} start={gradientStart} end={gradientEnd} style={styles.doneBtn}>
                  <PulseDot color={palette.white} />
                  <Text style={styles.doneLabel}>Done Speaking</Text>
                </LinearGradient>
              </TouchableOpacity>
              <Text style={[styles.hint, { color: theme.muted }]}>
                {manual ? 'tap when you finish your line' : 'auto-advances when you stop, or tap above'}
              </Text>
            </>
          ) : phase === 'paused' ? (
            <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={handleResume} style={[styles.resumeBtn, { backgroundColor: theme.text }]}>
              <Icon name="playFill" size={16} color={theme.bg} />
              <Text style={{ ...fonts.bold, fontSize: 16, color: theme.bg }}>Resume Scene</Text>
            </TouchableOpacity>
          ) : phase === 'error' ? (
            <>
              <Text style={[styles.hint, { color: theme.destructive }]}>{errorMsg}</Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <GradientButton small icon="refresh" label="Try again" style={{ flex: 1 }} onPress={() => void processStep(stepRef.current)} />
                <TouchableOpacity activeOpacity={PRESS_OPACITY}
                  onPress={() => { played.current.add(seq[step]); void processStep(step + 1); }}
                  style={[styles.skipBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
                >
                  <Text style={{ ...fonts.bold, fontSize: 14, color: theme.text }}>Skip line →</Text>
                </TouchableOpacity>
              </View>
            </>
          ) : null}
        </View>
      ) : null}

      {/* Footer controls */}
      {!idle ? (
        <View style={[styles.footer, { borderTopColor: theme.border }]}>
          <Ctl theme={theme} icon="pauseFill" label="Pause" show={running} onPress={() => void handlePause()} />
          <Ctl theme={theme} icon="redo" label="Redo line" show={running || phase === 'paused'} onPress={() => void handleRedo()} />
          <Ctl theme={theme} icon="arrowLeft" label="Back" show disabled={step === 0} onPress={() => void handleBack()} />
          <Ctl theme={theme} icon="refresh" label="Restart" show onPress={() => void handleRestart()} />
        </View>
      ) : null}

      {/* Overlays */}
      {countdown != null ? (
        <View style={styles.overlay}><Text style={styles.countdown}>{countdown}</Text></View>
      ) : null}
      {prep ? (
        <View style={[styles.overlay, { backgroundColor: 'rgba(0,0,0,0.6)' }]}>
          <View style={[styles.overlayCard, { backgroundColor: theme.surface }]}>
            <Waveform color={theme.accent2Fill} bars={7} max={26} />
            <Text style={{ ...fonts.bold, fontSize: 16, color: theme.text, marginTop: 14 }}>Preparing your AI scene partner…</Text>
            <View style={{ width: '100%', marginTop: 14 }}><ProgressBar progress={prep.done / prep.total} height={6} /></View>
            <Text style={{ ...fonts.semibold, fontSize: 12, color: theme.muted, marginTop: 8 }}>{prep.done}/{prep.total} lines</Text>
          </View>
        </View>
      ) : null}
      {phase === 'saving' ? (
        <View style={[styles.overlay, { backgroundColor: theme.bg }]}>
          <Icon name="theater" size={40} color={theme.accent} />
          <Text style={{ ...fonts.heavy, fontSize: 24, letterSpacing: -0.5, color: theme.text, marginTop: 10 }}>Scene complete</Text>
          <Text style={{ ...fonts.regular, fontSize: 14, color: theme.muted, marginTop: 6 }}>{saveStatus.text}</Text>
          {saveStatus.total ? (
            <View style={{ width: 220, marginTop: 14, alignItems: 'center', gap: 6 }}>
              <View style={{ alignSelf: 'stretch' }}><ProgressBar progress={(saveStatus.done ?? 0) / saveStatus.total} height={6} /></View>
              <Text style={{ ...fonts.semibold, fontSize: 12, color: theme.muted }}>{saveStatus.done}/{saveStatus.total}</Text>
            </View>
          ) : <ActivityIndicator color={theme.accent} style={{ marginTop: 16 }} />}
        </View>
      ) : null}
      {deviceLoss ? (
        <View style={[styles.overlay, { backgroundColor: 'rgba(248,250,252,0.96)' }]}>
          <View style={[styles.overlayCard, { backgroundColor: theme.surface, alignItems: 'flex-start' }]}>
            <View style={[styles.iconTile, { backgroundColor: theme.warningBg }]}><Icon name="micOff" size={18} color={theme.warning} /></View>
            <Text style={{ ...fonts.bold, fontSize: 16, color: theme.text, marginTop: 10 }}>{deviceLoss}</Text>
            <Text style={{ ...fonts.regular, fontSize: 13, color: theme.muted, lineHeight: 19, marginTop: 6 }}>
              Your scene is paused at line {step + 1}. Nothing you have recorded is lost — we will pick up from here.
            </Text>
            <GradientButton small label="Done, try again" style={{ marginTop: 14, alignSelf: 'stretch' }} onPress={() => void retryMic()} />
          </View>
        </View>
      ) : null}
      <DiagSheet open={diagOpen} onClose={() => setDiagOpen(false)} />
    </Screen>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────
type T = ReturnType<typeof useTheme>['theme'];

function StartPage({ theme, title, chars, count, isFocus, ready, blocked, manual, micState, overLimit, offline, lines, onStart, onUpgrade, onOpenSettings }: {
  theme: T; title: string; chars: string[]; count: number; isFocus: boolean; ready: boolean;
  blocked: { message: string; billingLocked?: boolean } | null; manual: boolean; micState: MicPermission; overLimit: boolean; offline: boolean;
  lines: PlayableLine[]; onStart: () => void; onUpgrade: () => void; onOpenSettings: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [script, setScript] = useState(false);
  return (
    <View style={{ flex: 1, paddingHorizontal: 20, paddingBottom: 16 }}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingTop: material ? 16 : 8, paddingBottom: 16 }}>
        <Text style={[typo.headline, { color: theme.text }]} accessibilityRole="header">{isFocus ? 'Focused practice' : 'Ready to rehearse'}</Text>
        {material ? null : (
          // iOS: one neutral card holds the title, the facts and the cue.
          <View style={[styles.iosFacts, { backgroundColor: theme.surfaceAlt }]}>
            <Text style={[typo.section, { color: theme.text }]}>{title}</Text>
            <View style={{ flexDirection: 'row', gap: 16, marginTop: 14 }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[typo.small, { color: theme.muted }]}>{chars.length > 1 ? 'Your roles' : 'Your role'}</Text>
                <Text style={[typo.titleLarge, { color: theme.text }]}>{chars.map(nameCase).join(' & ')}</Text>
              </View>
              <View style={{ gap: 2, alignItems: 'flex-end' }}>
                <Text style={[typo.small, { color: theme.muted }]}>{isFocus ? 'This round' : 'Scene length'}</Text>
                <Text style={[typo.titleLarge, { color: theme.text, fontVariant: ['tabular-nums'] }]}>{count} lines</Text>
              </View>
            </View>
            <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: theme.divider, marginVertical: 14 }} />
            <Text style={[typo.titleMedium, { color: theme.text }]}>{lines[0] && !lines[0].mine ? 'Scene partner speaks first' : 'You speak first'}</Text>
            <Text style={[typo.small, { color: theme.muted, marginTop: 4 }]}>{manual ? 'Tap Done Speaking after each line.' : 'Microphone listens during the scene.'}</Text>
          </View>
        )}
        {material ? (
        <>
        <Text style={[md.headline, { color: theme.text, marginTop: 20 }]}>{title}</Text>

        <View style={[styles.mdFacts, { backgroundColor: theme.surfaceAlt }]}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[md.body, { color: theme.muted }]}>{chars.length > 1 ? 'Your roles' : 'Your role'}</Text>
            <Text style={{ ...fonts.medium, fontSize: 22, lineHeight: 28, color: theme.text }}>{chars.map(nameCase).join(' & ')}</Text>
          </View>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={[md.body, { color: theme.muted }]}>{isFocus ? 'This round' : 'Scene length'}</Text>
            <Text style={{ ...fonts.medium, fontSize: 22, lineHeight: 28, color: theme.text }}>{count} lines</Text>
          </View>
        </View>

        <Text style={{ ...fonts.medium, fontSize: 18, lineHeight: 24, color: theme.text, marginTop: 40 }}>
          {lines[0] && !lines[0].mine ? 'Scene partner speaks first' : 'You speak first'}
        </Text>
        <Text style={[md.bodyLarge, { color: theme.muted, marginTop: 8 }]}>
          {manual ? 'Tap Done Speaking after each line.' : 'Microphone listens during the scene.'}
        </Text>
        </>
        ) : null}

        {micState === 'denied' && !blocked ? (
          <Notice theme={theme} text='Mic access is blocked, so auto-advance and scoring are off. Rehearse manually by tapping "Done Speaking" after each line, or' link="turn it on in Settings." onLink={onOpenSettings} />
        ) : null}
        {offline ? (
          <Notice theme={theme} text="You're offline. Your partner plays the voices saved on this phone, and this run stays on your phone with no analysis." />
        ) : null}
        {overLimit && !blocked && !offline ? (
          <Notice theme={theme} text="You've used all of this month's credits. You can still rehearse with cached voices." link="View usage" onLink={onUpgrade} />
        ) : null}
        {blocked ? (
          <Notice theme={theme} text={blocked.message} link={blocked.billingLocked ? undefined : 'View usage'} onLink={onUpgrade} />
        ) : null}

        <View style={{ marginTop: material ? 24 : 16 }}>
          <ListRow title="View script" leading={material ? undefined : <IconTile tint />} trailing="chevron" onPress={() => setScript(true)} />
        </View>
      </ScrollView>

      <GradientButton
        label={!ready ? 'Getting your scene ready…' : isFocus ? 'Start Focused Round' : 'Start Scene'}
        disabled={!ready || Boolean(blocked)}
        onPress={onStart}
      />

      {/* The script, read-only, over this page: closing it returns here. */}
      <Modal visible={script} animationType="slide" onRequestClose={() => setScript(false)} statusBarTranslucent navigationBarTranslucent>
        <View style={{ flex: 1, backgroundColor: theme.bg, paddingTop: insets.top, paddingBottom: insets.bottom }}>
          <View style={styles.mdSheetBar}>
            <IconButton icon="close" label="Close script" onPress={() => setScript(false)} />
            <Text numberOfLines={1} style={[typo.appBar, { flex: 1, marginLeft: 4, color: theme.text }]}>{title}</Text>
          </View>
          <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 24, gap: 16 }}>
            {lines.map((l, n) => (
              <View key={`${l.lineIndex}-${n}`} style={{ gap: 2 }}>
                <Text style={[typo.label, { color: l.mine ? theme.accent : theme.muted }]}>{nameCase(l.speaker)}{l.mine ? ' (you)' : ''}</Text>
                <Text style={[typo.bodyLarge, { color: theme.text }]}>{l.text}</Text>
              </View>
            ))}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

function Notice({ theme, text, link, onLink }: { theme: T; text: string; link?: string; onLink?: () => void }) {
  return (
    <View style={[styles.notice, { backgroundColor: theme.warningBg }]}>
      <Text style={{ ...fonts.regular, fontSize: 12.5, color: theme.warning, lineHeight: 18 }}>
        {text}{link ? <Text onPress={onLink} style={{ ...fonts.bold, textDecorationLine: 'underline' }}> {link}</Text> : null}
      </Text>
    </View>
  );
}

function StatusPill({ theme, phase, speaker, listening }: { theme: T; phase: Phase; speaker: string; listening: boolean }) {
  let bg = theme.surfaceAlt, fg = theme.muted, body: React.ReactNode = null;
  if (phase === 'loading') body = <><Waveform color={theme.muted} bars={3} min={4} max={8} width={5} /><Text style={[styles.pillText, { color: fg }]}>Generating voice…</Text></>;
  else if (phase === 'speaking') { fg = theme.text; body = <><Waveform color={theme.tpPartner} bars={5} /><Text style={[styles.pillText, { color: fg }]}>{speaker}</Text></>; }
  else if (phase === 'my-turn') { bg = theme.accentBg; fg = theme.tpYou; body = <><PulseDot color={theme.tpYou} /><Text style={[styles.pillText, { color: fg }]}>{listening ? 'Recording…' : 'Your line'}</Text>{listening ? <Waveform color={theme.tpYou} bars={4} /> : null}</>; }
  else if (phase === 'paused') body = <Text style={[styles.pillText, { color: fg }]}>Paused</Text>;
  else if (phase === 'error') { bg = 'rgba(220,38,38,0.10)'; fg = theme.destructive; body = <Text style={[styles.pillText, { color: fg }]}>Voice error</Text>; }
  else return <View style={{ height: 34 }} />;
  return <View style={[styles.pill, { backgroundColor: bg }]}>{body}</View>;
}

function PulseDot({ color }: { color: string }) {
  const v = useRef(new Animated.Value(1)).current;
  const reduceMotion = useReduceMotion();
  useEffect(() => {
    if (reduceMotion) { v.setValue(1); return; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 0.3, duration: 700, useNativeDriver: true }),
      Animated.timing(v, { toValue: 1, duration: 700, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [v, reduceMotion]);
  return <Animated.View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color, opacity: v }} />;
}

// One toolbar control. Four share the row, so on a 360dp phone each slot is
// ~72dp: too narrow for an icon BESIDE "Redo line". Icon over label (the
// Android bottom-bar layout) gives the label the slot's full width. A hidden
// control keeps its slot so the others never move under the actor's thumb.
function Ctl({ theme, icon, label, show, disabled, onPress }: {
  theme: T; icon: IconName; label: string; show: boolean; disabled?: boolean; onPress: () => void;
}) {
  if (!show) return <View style={{ flex: 1 }} />;
  return (
    <TouchableOpacity activeOpacity={PRESS_OPACITY}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      style={[styles.ctl, { borderColor: theme.border, backgroundColor: theme.surface, opacity: disabled ? 0.4 : 1 }]}
    >
      <Icon name={icon} size={16} color={theme.muted} />
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} maxFontSizeMultiplier={1.2} style={{ ...fonts.semibold, fontSize: 11, color: theme.muted }}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14 },
  loadingText: { ...fonts.semibold, fontSize: 13 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 24, paddingVertical: 8 },
  endBtn: { ...controlPill, borderWidth: 1 },
  focusBanner: { alignItems: 'center', paddingVertical: 6, marginTop: 4 },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  eyebrow: { ...fonts.bold, fontSize: 11, letterSpacing: 1.6, textTransform: 'uppercase' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: radii.pill, paddingHorizontal: 14, height: 34, marginBottom: 16 },
  pillText: { ...fonts.semibold, fontSize: 13 },
  lineCard: { alignSelf: 'stretch', borderWidth: 2, borderRadius: radii.card, paddingVertical: 28, paddingHorizontal: 22, alignItems: 'center' },
  speakerLabel: { ...fonts.bold, fontSize: 11, letterSpacing: 2, textTransform: 'uppercase', marginBottom: 14 },
  lineText: { ...fonts.medium, fontSize: 25, lineHeight: 34, letterSpacing: -0.3, textAlign: 'center' },
  speechPanel: { alignSelf: 'stretch', borderTopWidth: 1, marginTop: 20, paddingTop: 14, gap: 10, alignItems: 'center' },
  meterTrack: { alignSelf: 'stretch', height: 8, borderRadius: 4, overflow: 'hidden' },
  meterFill: { height: '100%', borderRadius: 4 },
  toast: { marginTop: 14, borderRadius: radii.tile, paddingVertical: 8, paddingHorizontal: 12 },
  hint: { ...fonts.regular, fontSize: 12.5, textAlign: 'center', lineHeight: 18 },
  doneBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, borderRadius: radii.card, paddingVertical: 20, shadowColor: palette.blue, shadowOpacity: 0.3, shadowRadius: 16, shadowOffset: { width: 0, height: 6 }, elevation: 5 },
  doneLabel: { ...fonts.bold, fontSize: 18, color: palette.white, letterSpacing: 0.3 },
  resumeBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: radii.card, paddingVertical: 18 },
  skipBtn: { ...controlPill, flex: 1, borderWidth: 1 },
  footer: { flexDirection: 'row', gap: buttonSpacing.rowGap, paddingHorizontal: 24, paddingTop: 12, paddingBottom: 6, marginTop: 14, borderTopWidth: 1 },
  ctl: { flex: 1, minWidth: 0, minHeight: 52, alignItems: 'center', justifyContent: 'center', gap: 3, paddingHorizontal: 6, paddingVertical: 6, borderWidth: 1, borderRadius: radii.cardSm },
  overlay: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.5)', paddingHorizontal: 24 },
  overlayCard: { alignSelf: 'stretch', borderRadius: radii.card, padding: 22, alignItems: 'center' },
  countdown: { ...fonts.heavy, fontSize: 112, color: palette.white, fontVariant: ['tabular-nums'] },
  notice: { alignSelf: 'stretch', borderRadius: radii.tile, padding: 12, marginTop: 16 },
  iconTile: { width: 36, height: 36, borderRadius: radii.tile, alignItems: 'center', justifyContent: 'center' },
  iosFacts: { borderRadius: radii.card, padding: 16, marginTop: 24 },
  mdFacts: { flexDirection: 'row', gap: 16, borderRadius: mdShape.card, padding: 16, minHeight: 124, marginTop: 40 },
  mdSheetBar: { flexDirection: 'row', alignItems: 'center', height: mdShape.appBar, paddingHorizontal: 8 },
});
