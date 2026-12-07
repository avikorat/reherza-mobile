import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Alert, Modal, ScrollView, Animated, useWindowDimensions, AppState, Platform, Pressable } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from '../components/Icon';
import type { IconName } from '../components/icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CameraView, useCameraPermissions, useMicrophonePermissions, type CameraType } from 'expo-camera';
import { useKeepAwake } from 'expo-keep-awake';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useToast } from '../components/Toast';
import { ApiError, Projects, Tts, Voices, playableLines } from '../api';
import { clipIdOf, isOffline, localClips, saveClip } from '../lib/offline';
import { fileUri, saveTake } from '../lib/recordings';
import { voiceFor } from '../lib/sceneSync';
import { activateSession, closeEngine, configureSession, playClip, prepareClip as preloadClip, startMic, stopPlayback, type MicHandle } from '../lib/engine';
import { levelWindow } from '../lib/pcm';
import { pickLocalEngine, releaseLocalStt, startLocalSession, type LocalPlan, type LocalSpeechSession } from '../lib/localStt';
import { buildPrepLines, estimateDuration, expectedMs, followProgress, hasBeat, LineTurn, newLevelGate, STUDIO_PATIENT_MS } from '../lib/rehearsal';
import { diag, newRunId } from '../lib/diag';
import { ensureSpeechPermission, speechAllowedNow, startSpeechSession, type SpeechSession } from '../lib/speech';
import { createSpokenStore } from '../components/SpokenLine';
import Teleprompter from '../components/Teleprompter';
import DiagSheet from '../components/DiagSheet';
import { initialTake, reduceTake, takeControls, type Take, type TakeEvent } from '../lib/takeMachine';
import { PROMPTER_DEFAULTS, parsePrompter, type PrompterSettings } from '../lib/teleprompter';
import { openSettingsForPermission, useOnForeground } from '../lib/permissions';
import { useReduceMotion } from '../lib/motion';
import { fonts, radii, palette, stageSurfaces, RED_DOT, PRESS_OPACITY, controlChip } from '../theme';
import type { PlayableLine, Project, RootStackParamList } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'Studio'>;

type Stage = null | 'checking' | 'camera' | 'voices';
const PROMPTER_KEY = 'reherza.studio.teleprompter.v1';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const fmt = (ms: number) => { const s = Math.floor(Math.max(0, ms) / 1000); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

// The web's Studio in self-tape mode: credits check → camera → the partner's
// lines are generated up front → count-in → the camera records while the AI
// partner reads every other role. Your line ends on its own, as on the web:
// speech recognition follows it word by word next to the camera (Android 13+,
// iOS) and moves on once you've said it through and paused. Without
// recognition, a metered mic ends the turn on trailing silence; with no mic at
// all, the line is timed. "Next line" stays as a manual override.
//
// The take is an explicit state machine (lib/takeMachine): every change of
// line, pause, resume and stop goes through it, so a double tap, a late
// playback callback or a stale timer can't skip, repeat or reorder a line.
//
// Opening Reading aids pauses the scene AND the recording, as the web does;
// closing them leaves a Resume button, so nothing moves until the actor is
// ready. Flipping the camera mid-take ends that recording (the camera has to
// rebind), so — like the web when a take can't continue — it starts a new take
// from the current line after a fresh count-in.
export default function StudioScreen({ navigation, route }: Props) {
  const projectId = route.params?.id;
  const countdownSec = [0, 3, 5, 10].includes(route.params?.countdown ?? -1) ? route.params!.countdown! : 3;
  const toast = useToast();
  useKeepAwake();
  const cameraRef = useRef<CameraView | null>(null);
  const [camPerm, requestCamPerm, getCamPerm] = useCameraPermissions();
  const [micPerm, requestMicPerm, getMicPerm] = useMicrophonePermissions();
  const [facing, setFacing] = useState<CameraType>('front');
  const [cameraReady, setCameraReady] = useState(false);
  // The camera view is remounted (new key) when it fails to start; after two
  // tries the actor gets an error with Retry instead of a black screen.
  const [camKey, setCamKey] = useState(0);
  const [camError, setCamError] = useState<string | null>(null);
  const camRetries = useRef(0);
  const cameraReadyRef = useRef(false);
  cameraReadyRef.current = cameraReady;
  // Bumped to roll a new take (flip & restart, try again): the count-in
  // effect can't rely on cameraReady changing, as iOS never re-fires it.
  const [roll, setRoll] = useState(0);
  const [project, setProject] = useState<Project | null>(null);
  const [lines, setLines] = useState<PlayableLine[]>([]);
  const [stage, setStage] = useState<Stage>('checking');
  const [prep, setPrep] = useState<{ done: number; total: number } | null>(null);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [recording, setRecordingState] = useState(false);
  const [recPausedState, setRecPausedState] = useState(false);
  // Teleprompter settings: how the script looks, never the recording. Saved
  // across sessions.
  const [aidsOpen, setAidsOpen] = useState(false);
  const [diagOpen, setDiagOpen] = useState(false);
  const [ps, setPs] = useState<PrompterSettings>(PROMPTER_DEFAULTS);
  // What recognition has heard of your current line, for the word-by-word highlight.
  const spoken = useRef(createSpokenStore()).current;

  // ── The take ──
  const takeRef = useRef<Take>(initialTake());
  const [take, setTake] = useState<Take>(initialTake());
  /** Apply an event; false when it isn't allowed from the current state. */
  const send = (e: TakeEvent): boolean => {
    const next = reduceTake(takeRef.current, e);
    if (!next) { diag('take.rejected', { run: runId.current, event: e.type, state: takeRef.current.state, line: takeRef.current.line }); return false; }
    diag('take.state', { run: runId.current, event: e.type, from: takeRef.current.state, to: next.state, line: next.line });
    takeRef.current = next;
    setTake(next);
    return true;
  };

  const clips = useRef<Map<number, string>>(new Map());
  const linesRef = useRef<PlayableLine[]>([]);
  const titleRef = useRef('');
  const skipped = useRef<number[]>([]);
  const startedAt = useRef(0);
  const discard = useRef(false);
  const alive = useRef(true);
  const recordingRef = useRef(false);
  const setRecording = (r: boolean) => { recordingRef.current = r; setRecordingState(r); };
  // Bumped per recording: a take ended by a flip resolves late and is ignored.
  const recToken = useRef(0);
  // Bumped per partner playback: only the latest clip (or mock timer) may
  // move the scene on — one replayed after Resume supersedes the paused one.
  const partnerToken = useRef(0);
  // What the active line is actually doing, for the status pill: a partner
  // line is "preparing" until sound plays; yours until a mic source is live.
  const [activity, setActivity] = useState<null | 'preparing' | 'playing' | 'listening' | 'speaking'>(null);
  // The partner's clip didn't play after retries: the line is held with
  // Try again (Resume) and Skip (Next line).
  const [partnerError, setPartnerErrorState] = useState(false);
  const partnerErrorRef = useRef(false);
  const setPartnerError = (v: boolean) => { partnerErrorRef.current = v; setPartnerErrorState(v); };
  const runId = useRef(newRunId());
  // Paused time is cut from the take's clock so the timer matches the video.
  const recPaused = useRef(false);
  const pausedAt = useRef(0);
  const pausedTotal = useRef(0);
  const takeMs = () => Date.now() - startedAt.current - pausedTotal.current - (recPaused.current ? Date.now() - pausedAt.current : 0);
  const aidsOpenRef = useRef(false);
  const rollFrom = useRef(0);
  const insets = useSafeAreaInsets();

  const granted = !!(camPerm?.granted && micPerm?.granted);

  // ── Teleprompter settings, persisted ──
  useEffect(() => {
    AsyncStorage.getItem(PROMPTER_KEY).then((raw) => { if (alive.current) setPs(parsePrompter(raw)); }).catch(() => {});
  }, []);
  const updatePs = (patch: Partial<PrompterSettings>) => {
    setPs((cur) => {
      const next = { ...cur, ...patch };
      AsyncStorage.setItem(PROMPTER_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  };

  const leave = useCallback((title: string, message: string) => {
    discard.current = true;
    cameraRef.current?.stopRecording();
    void stopPlayback();
    Alert.alert(title, message);
    navigation.goBack();
  }, [navigation]);

  // ── 1. Load + credits check (nothing records before this passes) ──
  useEffect(() => {
    alive.current = true;
    if (!projectId) { navigation.goBack(); return; }
    // iOS: the camera records through the app's audio session (patches/
    // expo-camera), so it's play-and-record and active before the camera opens.
    configureSession('selftape');
    activateSession();
    void (async () => {
      try {
        const [p, assigns] = await Promise.all([Projects.get(projectId), Voices.forProject(projectId).catch(() => [])]);
        if (!alive.current) return;
        const ls = playableLines(p);
        if (!ls.length || !ls.some((l) => l.mine)) {
          leave('Set up this script first', 'Pick the character you are playing before recording a self-tape.');
          return;
        }
        const voiceOf = voiceFor(assigns);
        const prepLines = buildPrepLines(ls, (l) => !(l as PlayableLine).mine, voiceOf);
        if (prepLines.length) {
          const batch = { profile: 'enhanced' as const, sceneTitle: p.title, projectId, lines: prepLines };
          const v = await Tts.preflight(batch);
          if (!alive.current) return;
          if (!v.allowed) {
            const out = (v.code ?? 'insufficient_voice_allowance') === 'insufficient_voice_allowance';
            leave(
              out ? 'Not enough AI voice credits' : 'Your self-tape couldn’t start',
              `${v.error ?? 'You don’t have enough AI voice credits remaining to start this session.'}\n\n${out ? 'Your self-tape didn’t start, so nothing was recorded and no credits were used.' : 'Your self-tape didn’t start. Nothing was recorded.'}`
            );
            return;
          }
        }
        linesRef.current = ls;
        titleRef.current = p.title;
        setProject(p);
        setLines(ls);
        setStage('camera');

        // ── 3. Generate every partner line now, so the take never waits ──
        // As on the web: first wait for the server to have the whole batch
        // ready (Tts.prepare), then fetch each line — by then a cache hit.
        const aiSteps = ls.map((l, i) => (l.mine ? -1 : i)).filter((i) => i >= 0);
        // Lines already saved on the phone play from there (lib/offline):
        // nothing to prepare for them, online or off.
        const idOf = (s: number) => clipIdOf(ls[s], voiceOf(ls[s].speaker));
        const store = await localClips();
        for (const s of aiSteps) { const saved = store.get(idOf(s)); if (saved) clips.current.set(s, saved); }
        const missing = aiSteps.filter((s) => !clips.current.has(s));
        let offline = await isOffline();
        // Lines the server refused for credits (402) beyond the withheld edits.
        const refused: ApiError[] = [];
        let withheld = 0;
        if (missing.length && !offline) {
          const run = runId.current;
          setPrep({ done: 0, total: missing.length });
          try {
            const r = await Tts.prepare({ profile: 'enhanced', sceneTitle: p.title, projectId, lines: prepLines }, ({ ready, total }) => {
              if (alive.current && total) setPrep({ done: Math.min(missing.length, Math.round((ready / total) * missing.length)), total: missing.length });
            });
            diag('tts.prepare.ready', { run, total: r.total, generated: r.generated, cached: r.cached, withheld: r.withheld });
            withheld = r.withheld ?? 0;
            if (r.withheld) {
              const n = r.withheld;
              toast({ title: "Some lines won't be voiced", description: `${n} edited ${n === 1 ? 'line' : 'lines'} can't get a new voice while you're out of credits. ${n === 1 ? 'It' : 'They'}'ll play as a silent read.` });
            }
          } catch (e) {
            if (!alive.current) return;
            const body = e instanceof ApiError ? (e.body as { code?: string; error?: string } | null) : null;
            diag('tts.prepare.failed', { run, status: e instanceof ApiError ? e.status : 0, code: body?.code });
            // The server can't be reached: record on what's saved on the phone.
            // Only when the phone really is offline; a dropped request on a
            // connected phone would otherwise record against a silent partner.
            if (e instanceof ApiError && e.status === 0 && (await isOffline())) offline = true;
            else {
              const credits = (e instanceof ApiError && e.status === 402) || body?.code === 'insufficient_voice_allowance';
              leave(
                credits ? 'Not enough AI voice credits' : 'Your self-tape couldn’t start',
                `${body?.error || (e instanceof Error && e.message) || 'Your scene partner’s voices couldn’t be prepared.'}\n\nYour self-tape didn’t start. Nothing was recorded${credits ? ' and no credits were used' : ''}.`
              );
              return;
            }
          }
          if (!alive.current) return;

          const fetchLine = async (s: number) => {
            const l = ls[s], prev = ls[s - 1], next = ls[s + 1];
            const res = await Tts.speak({
              text: l.text, voiceId: voiceOf(l.speaker), profile: 'enhanced', speaker: l.speaker, sceneTitle: p.title, projectId,
              contextBefore: prev ? `${prev.speaker}: ${prev.text}` : undefined,
              contextAfter: next ? `${next.speaker}: ${next.text}` : undefined,
              action: [l.action, l.deliveryNote].filter((v) => v?.trim()).join('; ') || undefined,
              emotion: l.emotion, intensity: l.intensity, audioTags: l.audioTags,
            });
            return res.mock ? `mock:${estimateDuration(l.text)}` : await saveClip(idOf(s), res.audioBase64, res.mimeType);
          };
          let done = 0, cursor = 0;
          let failure: { line: number; status: number; message: string } | null = null;
          // Skipped when the server dropped out during prepare.
          const worker = async () => {
            while (!offline && cursor < missing.length && alive.current && !failure) {
              const s = missing[cursor++];
              try {
                // One retry for a transient failure (network, server busy).
                clips.current.set(s, await fetchLine(s).catch(async (e) => {
                  if (e instanceof ApiError && e.status === 402) throw e;
                  diag('tts.fetch.retry', { run, line: s, status: e instanceof ApiError ? e.status : 0 });
                  await sleep(1000);
                  return fetchLine(s);
                }));
              } catch (e) {
                if (e instanceof ApiError && e.status === 402) {
                  // Over the limit for this line: a silent read, as on the web.
                  refused.push(e);
                  diag('tts.fetch.refused', { run, line: s, code: (e.body as { code?: string } | null)?.code ?? '' });
                  clips.current.set(s, `mock:${estimateDuration(ls[s].text)}`);
                } else {
                  const status = e instanceof ApiError ? e.status : 0;
                  const message = (e instanceof ApiError && (e.body as { error?: string } | null)?.error) || (e instanceof Error ? e.message : 'Unknown error');
                  failure ??= { line: s, status, message };
                  diag('tts.fetch.failed', { run, line: s, status });
                }
              } finally {
                done++;
                if (alive.current) setPrep({ done, total: missing.length });
              }
            }
          };
          await Promise.all(Array.from({ length: Math.min(3, missing.length) }, worker));
          if (!alive.current) return;
          const f = failure as { line: number; status: number; message: string } | null;
          if (f?.status === 0 && (await isOffline())) offline = true;
          else if (f) {
            leave('Your self-tape couldn’t start', `Your scene partner’s line ${f.line + 1} couldn’t be generated (${f.message}${f.status ? `, ${f.status}` : ''}). Your self-tape didn’t start. Nothing was recorded.`);
            return;
          }
          // Never record against a silent partner without saying why.
          if (refused.length > withheld) {
            const message = refused[0].message || 'You’re out of credits, so your scene partner’s lines can’t be voiced.';
            if (refused.length >= missing.length) {
              leave('Not enough AI voice credits', `${message}\n\nYour self-tape didn’t start. Nothing was recorded.`);
              return;
            }
            toast({ title: 'AI voice paused', description: `${refused.length} partner ${refused.length === 1 ? 'line' : 'lines'} will play as a silent read. ${message}`, variant: 'destructive' });
          }
        }
        // Mock audio plays nothing (the web says so too): tell the actor up
        // front instead of leaving the partner silently mute.
        const mocks = [...clips.current.values()].filter((c) => c.startsWith('mock:')).length - refused.length;
        // Offline, a line never saved on the phone is a silent read.
        const unsaved = offline ? aiSteps.filter((s) => !clips.current.has(s)) : [];
        for (const s of unsaved) clips.current.set(s, `mock:${estimateDuration(ls[s].text)}`);
        if (offline) toast({ title: 'Recording offline', description: `${unsaved.length ? `${unsaved.length} partner ${unsaved.length === 1 ? 'line isn’t' : 'lines aren’t'} saved on this phone yet and will play as silent reads. ` : ''}Your take is kept on this phone.` });
        if (mocks) toast({ title: 'Your scene partner is silent', description: 'The server sent placeholder audio instead of real voices (no voice key is set up on it), so those lines run as silent reads.', variant: 'destructive' });
        // Speech access and the on-device engine are settled now, while the
        // scene is being prepared: any system prompt (iOS speech permission,
        // Android's offline-model download) comes here, never during the
        // count-in or the take.
        // Self-Tape records video *with audio* through the camera, and on
        // Android the camera takes the microphone: a second recorder (our Vosk
        // / Whisper engine) is then starved — it gets silence, so no words
        // reach the follower, no speech is detected, and every line waits out
        // the stall timer (~5-6 s). The phone's recognizer runs as a system
        // service that shares the mic with the camera, so Self-Tape uses it.
        // (The Rehearsal Room has no camera and keeps the fast Vosk engine.)
        localStt.current = null;
        speechOk.current = await ensureSpeechPermission();
        if (!alive.current) return;
        setPrep(null);
        setStage(null);
      } catch (e) {
        leave("Couldn't open the Studio", e instanceof Error ? e.message : 'Please try again.');
      }
    })();
    return () => {
      alive.current = false;
      partnerToken.current += 1;
      listenToken.current += 1;
      endListen.current();
      void endSession();
      stopPlayback();
      void closeEngine();
      void releaseLocalStt();
    };
  }, [projectId]);

  // ── 2. Camera + mic: the system prompts, or Settings once refused ──
  const askedRef = useRef(false);
  const askForAccess = async () => {
    const blocked = (camPerm && !camPerm.granted && !camPerm.canAskAgain) || (micPerm && !micPerm.granted && !micPerm.canAskAgain);
    if (blocked) { await openSettingsForPermission('camera'); return; }
    if (!camPerm?.granted) await requestCamPerm();
    if (!micPerm?.granted) await requestMicPerm();
  };
  useEffect(() => {
    if (!camPerm || !micPerm || askedRef.current || granted) return;
    askedRef.current = true;
    void askForAccess();
  }, [camPerm, micPerm]);

  // ── 4. Count in, then roll ──
  const startedRef = useRef(false);
  useEffect(() => {
    if (stage !== null || !granted || !cameraReady || startedRef.current) return;
    if (!send({ type: 'COUNT_IN' })) return;
    startedRef.current = true;
    void (async () => {
      configureSession('selftape');
      // The recognizer warms up during the count-in (its engine and permission
      // were settled while the scene was prepared), so the first line is
      // followed from its first word.
      if (localStt.current) void startLocalTake();
      else ensureSession();
      // The first partner line is decoded before it's needed.
      const first = linesRef.current[rollFrom.current];
      const firstClip = first && !first.mine ? clips.current.get(rollFrom.current) : undefined;
      if (firstClip && !firstClip.startsWith('mock:')) preloadClip(firstClip);
      // The count-in holds while Reading aids are open.
      const waitAids = async () => { while (aidsOpenRef.current && alive.current) await sleep(200); };
      for (let n = countdownSec; n > 0 && alive.current; n--) {
        await waitAids();
        setCountdown(n);
        await sleep(1000);
      }
      await waitAids();
      // A flip during the count-in rebinds the camera (Android): record on the new one.
      while (!cameraReadyRef.current && alive.current) await sleep(100);
      diag('stt.mode', { run: runId.current, mode: localStt.current ? localStt.current.engine : speechOk.current ? 'device' : 'level-only' });
      setCountdown(null);
      if (!alive.current) return;
      void record();
      // The recorder takes a moment to actually start (CameraX longer than
      // AVFoundation); without this the partner's first words miss the take.
      // ponytail: fixed lead-in; switch to a recording-started event if expo-camera adds one.
      await sleep(Platform.OS === 'android' ? 700 : 350);
      if (!alive.current || !recordingRef.current) return;
      const from = rollFrom.current;
      if (send({ type: 'ROLL', line: from, mine: linesRef.current[from].mine })) enterLine(from);
    })();
  }, [stage, granted, cameraReady, roll]);

  const record = async () => {
    if (!cameraRef.current || recordingRef.current) return; // never two recordings
    const token = ++recToken.current;
    diag('recording.start', { run: runId.current, token });
    setRecording(true);
    startedAt.current = Date.now();
    pausedTotal.current = 0;
    recPaused.current = false;
    setRecPausedState(false);
    try {
      // H.264, as the web uploads: iOS would otherwise pick HEVC, which many
      // browsers can't play back.
      const video = await cameraRef.current.recordAsync({ maxDuration: 600, codec: 'avc1' });
      if (token !== recToken.current) return;
      diag('recording.finalized', { run: runId.current, token, ok: !!video?.uri });
      setRecording(false);
      if (discard.current || !alive.current) return;
      if (!video?.uri) { takeFailed(); return; }
      // Stopped by Stop, the end of the script, the 10-minute cap or the app
      // going to the background: the camera has finalized what was recorded.
      silenceScene();
      if (takeRef.current.state !== 'completing') send({ type: 'FINISH' });
      send({ type: 'FINALIZED' });
      if (skipped.current.length) {
        toast({ title: `${skipped.current.length} line${skipped.current.length === 1 ? '' : 's'} couldn't be voiced`, description: 'Your scene partner skipped them so the take could keep running.', variant: 'destructive' });
      }
      // Kept on the phone before review, so a take is never lost (lib/recordings).
      const durationMs = Math.max(1000, takeMs());
      const mimeType = video.uri.toLowerCase().endsWith('.mov') ? 'video/quicktime' : 'video/mp4';
      const kept = await saveTake({ projectId, title: titleRef.current, uri: video.uri, durationMs, mimeType }).catch(() => null);
      if (!alive.current) return;
      navigation.replace('TakeReview', { id: projectId, uri: kept?.file ? fileUri(kept, kept.file) : video.uri, durationMs, recordingId: kept?.id });
    } catch (e) {
      if (token !== recToken.current) return;
      diag('recording.failed', { run: runId.current, token, message: e instanceof Error ? e.message : String(e) });
      setRecording(false);
      if (!discard.current && alive.current) takeFailed();
    }
  };

  // The camera stopped recording on its own (it was taken away, or never
  // started): stop the scene rather than play on to nothing, and offer a
  // fresh take on a freshly mounted camera.
  const takeFailed = () => {
    silenceScene();
    void endSession();
    if (!send({ type: 'FAIL' })) return;
    Alert.alert('Recording stopped', 'Your camera stopped recording, so this take wasn’t saved.', [
      { text: 'Back to script', style: 'cancel', onPress: () => navigation.goBack() },
      { text: 'Try again', onPress: () => restartTake(0) },
    ]);
  };
  const restartTake = (from: number) => {
    recToken.current += 1;
    void endSession();
    setRecording(false);
    skipped.current = [];
    rollFrom.current = from;
    startedRef.current = false;
    send({ type: 'RESET', line: from });
    remountCamera(true);
    setRoll((n) => n + 1);
  };
  const remountCamera = (fresh = false) => {
    if (fresh) { camRetries.current = 0; setCamError(null); }
    setCameraReady(false);
    setCamKey((k) => k + 1);
  };
  const cameraFailed = (why: string) => {
    if (camRetries.current++ < 2) remountCamera();
    else setCamError(why);
  };
  // onCameraReady can be lost (another camera view released the camera after
  // this one bound it); a camera that isn't up in 5 s is restarted.
  useEffect(() => {
    if (!granted || cameraReady || camError) return;
    const id = setTimeout(() => cameraFailed('Your camera didn’t start.'), 5000);
    return () => clearTimeout(id);
  }, [granted, cameraReady, camKey, camError]);

  // ── 5. The scene: the partner speaks, you speak, silence moves it on ──
  // Bumped whenever the user's turn ends, so a late result, sample or timer is ignored.
  const listenToken = useRef(0);
  const endListen = useRef<() => Promise<unknown>>(() => Promise.resolve());
  // Word-by-word recognition, settled before the take rolls (Android 13+, iOS).
  const speechOk = useRef(false);
  // Back from Settings: camera, mic and speech as they are now, so a
  // permission just turned on works without leaving the Studio.
  useOnForeground(() => {
    void getCamPerm();
    void getMicPerm();
    if (!speechOk.current) void speechAllowedNow().then((ok) => { if (ok) speechOk.current = true; });
  });
  // One recognizer for the whole take (as the web's self-tape): no warm-up at
  // the top of each line, nothing for the partner to wait on between lines.
  const speechSession = useRef<SpeechSession | null>(null);
  // The listening line's fallback, for when recognition can't run any more.
  const onSpeechFatal = useRef<() => void>(() => {});
  const ensureSession = () => {
    if (!speechOk.current || speechSession.current) return speechSession.current;
    speechSession.current = startSpeechSession({
      vocabulary: linesRef.current.filter((l) => l.mine).map((l) => l.text),
      iosMode: 'videoRecording',
      tag: { run: runId.current },
      onFatal: () => { speechSession.current = null; speechOk.current = false; onSpeechFatal.current(); },
    });
    return speechSession.current;
  };
  // Local mode (Android, model ready): one engine mic for the take feeds
  // both the recognizer and the listening line's loudness.
  const localStt = useRef<LocalPlan | null>(null);
  const local = useRef<LocalSpeechSession | null>(null);
  const takeMic = useRef<MicHandle | null>(null);
  const micLevel = useRef<((db: number, now: number) => void) | null>(null);
  const localStarting = useRef<Promise<void> | null>(null);
  const startLocalTake = () => {
    localStarting.current ??= (async () => {
      try {
        const plan = localStt.current;
        if (!plan) return;
        const ls = startLocalSession(plan, {
          tag: { run: runId.current },
          // Recognition gone for good: the mic still gives levels, so lines
          // keep ending on silence; only the word follower stops.
          onFatal: () => { const l = local.current; local.current = null; void l?.stop(); onSpeechFatal.current(); },
        });
        if (!alive.current) { void ls.stop(); return; }
        local.current = ls;
        const feed = levelWindow(50, (db, now) => micLevel.current?.(db, now));
        takeMic.current = await startMic((frame, rate) => { local.current?.pushFrame(frame, rate); feed(frame, rate, Date.now()); });
      } catch (e) {
        diag('stt.take_failed', { run: runId.current, message: e instanceof Error ? e.message : String(e) });
        localStt.current = null;
      } finally {
        localStarting.current = null;
      }
    })();
    return localStarting.current;
  };
  const endSession = () => {
    const ss = speechSession.current, ls = local.current, mic = takeMic.current;
    speechSession.current = null; local.current = null; takeMic.current = null; micLevel.current = null;
    return Promise.all([ss?.stop(), ls?.stop(), mic?.stop()]).then(() => undefined);
  };
  // The room's noise floor, learned across the take.
  const gate = useRef(newLevelGate());
  /** Stop listening; resolves once the mic is released (recognizer ended, meter stopped). */
  const stopListening = () => {
    listenToken.current += 1;
    const released = endListen.current();
    endListen.current = () => Promise.resolve();
    spoken.set(0);
    return released;
  };
  /** Stop everything that moves the scene: partner audio, its timers, the
   *  listener. Resolves once the mic is released. */
  const silenceScene = () => { partnerToken.current += 1; stopPlayback(); setActivity(null); return stopListening(); };

  /** Move on from line `from`. Ignored unless `from` is the active, running line. */
  const advance = (from: number, how: 'ADVANCE' | 'SKIP' = 'ADVANCE') => {
    const ls = linesRef.current;
    const to = from + 1;
    if (!send({ type: how, from, to, mine: to < ls.length ? ls[to].mine : null })) return;
    diag('line.completed', { run: runId.current, line: from, how });
    if (to >= ls.length) { finishTake(); return; }
    enterLine(to);
  };

  /** Start the active line: listen for yours, play the partner's. */
  const enterLine = (s: number) => {
    const released = silenceScene();
    setPartnerError(false);
    if (linesRef.current[s].mine) { void released.then(() => listen(s)); return; }
    const token = partnerToken.current;
    const tag = { run: runId.current, line: s };
    const clip = clips.current.get(s);
    if (!clip) { diag('tts.missing', tag); skipped.current.push(s); advance(s); return; }
    if (clip.startsWith('mock:')) {
      setActivity('playing');
      setTimeout(() => { if (token === partnerToken.current) advance(s); }, Number(clip.slice(5)));
      return;
    }
    // "Partner speaking" only once sound is actually playing.
    setActivity('preparing');
    // The partner speaks only after the previous turn's recognizer has fully
    // let go of the mic: a recognizer still closing can take audio focus,
    // and expo-audio pauses every player when focus is lost.
    // Preload the next partner line only once this clip has claimed its own
    // preloaded player: preloading earlier replaced it, so it played cold.
    const preloadNext = () => {
      const next = linesRef.current[s + 1];
      const c = next && !next.mine ? clips.current.get(s + 1) : undefined;
      if (c && !c.startsWith('mock:')) preloadClip(c);
    };
    void released
      .then(() => (token === partnerToken.current ? playClip(clip, () => { if (token === partnerToken.current) { setActivity('playing'); preloadNext(); } }, tag) : 'stopped' as const))
      .then((end) => {
        if (token !== partnerToken.current) return;
        if (end === 'ended') advance(s);
        // A call or another app took the audio: hold this line, as Pause does.
        else if (end === 'interrupted') pause();
        // It never played after retries: never count it as spoken. Hold the
        // line with Try again / Skip, instead of moving on in silence.
        else if (end === 'error') { pause(); setPartnerError(true); }
      });
  };

  // The web's self-tape endpointing: silence is read from the audio level and
  // recognition sets how much of it ends the line (see LineTurn).
  const listen = (s: number) => {
    const token = ++listenToken.current;
    const live = () => token === listenToken.current && takeRef.current.state === 'user-line' && takeRef.current.line === s && alive.current;
    if (!live()) return;
    spoken.set(0);
    const tag = { run: runId.current, line: s };
    // "Listening" only once a mic source is actually live.
    setActivity('preparing');
    const lineObj = linesRef.current[s];
    const text = lineObj.text;
    const expected = expectedMs(text);
    const next = clips.current.get(s + 1);
    if (next && !next.startsWith('mock:')) preloadClip(next);
    const turn = new LineTurn(text, expected, STUDIO_PATIENT_MS, gate, { cueAfter: lineObj.cueAfter, beat: hasBeat(lineObj) });
    // Every turn end says why (level / words-quiet / cue / stall) and how much
    // of the line was heard, so the logs show exactly where any delay came from.
    const finish = (by: 'level' | 'final' | 'quiet' | 'cue' | 'stall') => {
      if (!live()) return;
      diag('turn.end', { ...tag, by, ...turn.stats() });
      advance(s);
    };
    // Self-Tape may get words but no audio level (the camera holds the mic),
    // so the turn can also end from recognition alone, once the words stop:
    // soon after the line's ending is heard; later if most of it was; and
    // eventually for anything heard at all — never the 5 s+ stall while
    // recognition is clearly following the actor.
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const QUIET_AFTER_END_MS = 400;
    const QUIET_WEAK_MS = 1500;
    const QUIET_ANY_MS = 2500;
    // A recognition result: follow the words, and a [CUE] reached ends the line now.
    // A final result closes a segment only after the recognizer has heard a
    // pause, so with the ending already heard there is nothing left to wait for.
    const onWords = (t: string, final = false) => {
      if (!live()) return;
      lastActivity = Date.now();
      const cued = turn.transcript(t);
      spoken.set(followProgress(text, t, spoken.get()));
      if (cued) { finish('cue'); return; }
      if (final && turn.reachedEnd()) { finish('final'); return; }
      const delay = turn.reachedEnd() ? QUIET_AFTER_END_MS : turn.coverage >= 0.75 ? QUIET_WEAK_MS : turn.coverage > 0 ? QUIET_ANY_MS : 0;
      if (delay) {
        clearTimeout(quiet);
        quiet = setTimeout(() => finish('quiet'), delay);
      }
    };
    let stopSpeech: () => Promise<void> = () => Promise.resolve();
    let stopMeter: () => Promise<unknown> = () => Promise.resolve();
    let metering = false;
    let gotVolume = false;
    let heardSaid = false;
    let probe: ReturnType<typeof setTimeout> | undefined;
    // Stall guard: no sound and no new words for this long (the actor skipped
    // the line, or every level source is silenced) moves the scene on.
    // ponytail: fixed grace; tune per device if it cuts actors off.
    let lastActivity = Date.now();
    const stallMs = Math.max(5000, expected * 1.5 + 2000);
    const stall = setInterval(() => { if (live() && Date.now() - lastActivity > stallMs) finish('stall'); }, 250);
    endListen.current = () => { clearInterval(stall); clearTimeout(probe); clearTimeout(quiet); return Promise.all([stopSpeech(), stopMeter()]); };
    const markListening = () => { if (live()) { lastActivity = Date.now(); setActivity((a) => (a === 'speaking' ? a : 'listening')); } };

    const onLevel = (db: number) => {
      if (!live()) return;
      const now = Date.now();
      const done = turn.level(db, now, local.current?.vad);
      if (gate.current.speaking) {
        lastActivity = now;
        if (!heardSaid) { heardSaid = true; setActivity('speaking'); }
      }
      if (done) finish('level');
    };
    // No metered fallback in Self-Tape: the camera is recording through the
    // mic, so a second recorder here would get only silence and could disturb
    // the take's own audio. The line ends from recognition (onWords) instead.
    const meter = () => { if (!metering) { metering = true; diag('meter.skipped', tag); } };

    // Local mode: loudness and speech (VAD) from the take mic, words from the local session.
    if (localStt.current) {
      const attach = () => {
        if (!live()) return;
        if (!takeMic.current) { meter(); return; } // the take mic didn't start
        micLevel.current = onLevel;
        markListening();
        const ls = local.current;
        onSpeechFatal.current = () => { if (live()) turn.speechLost(); };
        ls?.beginLine({ expected: text, onReady: markListening, onTranscript: onWords });
        stopSpeech = () => { ls?.endLine(); if (micLevel.current === onLevel) micLevel.current = null; onSpeechFatal.current = () => {}; return Promise.resolve(); };
      };
      // Back from the background the take mic was stopped: start it again.
      if (!takeMic.current) void startLocalTake().then(attach);
      else attach();
      return;
    }
    if (!speechOk.current) { meter(); return; }

    const ss = ensureSession();
    if (!ss) { meter(); return; }
    onSpeechFatal.current = () => { if (!live()) return; turn.speechLost(); meter(); };
    ss.beginLine({
      onReady: markListening,
      onTranscript: onWords,
      onVolume: (db) => { gotVolume = true; onLevel(db); },
    });
    stopSpeech = () => { ss.endLine(); onSpeechFatal.current = () => {}; return Promise.resolve(); };
    // Some Android recognition services never report volume.
    probe = setTimeout(() => { if (live() && !gotVolume) meter(); }, 1500);
  };

  // ── Controls ──
  // Next line carries the line it was pressed on: a second tap that lands
  // after the scene has moved is rejected by the machine, not applied twice.
  // On a partner line whose audio failed, it skips that line on purpose.
  const nextLine = (from: number) => {
    if (takeRef.current.state === 'paused' && partnerErrorRef.current) { skipLine(from); return; }
    advance(from);
  };
  const unpauseRecording = () => {
    if (!recPaused.current) return;
    pausedTotal.current += Date.now() - pausedAt.current;
    recPaused.current = false;
    setRecPausedState(false);
    cameraRef.current?.toggleRecordingAsync().catch(() => {});
  };
  const skipLine = (from: number) => {
    if (takeRef.current.state !== 'paused' || takeRef.current.line !== from) return;
    unpauseRecording();
    advance(from, 'SKIP');
  };
  // Pause stops the partner, holds the line, and pauses the recording itself
  // where the camera supports it (Android; iOS 18+).
  const pause = () => {
    if (!send({ type: 'PAUSE' })) return;
    void silenceScene();
    // The mic stops while paused (as the permission text says); your next
    // line starts the recognizer and the take mic again.
    void endSession();
    if (!recordingRef.current || recPaused.current) return;
    let canToggle = false;
    try { canToggle = !!cameraRef.current?.getSupportedFeatures().toggleRecordingAsyncAvailable; } catch {}
    if (!canToggle) return;
    recPaused.current = true;
    pausedAt.current = Date.now();
    setRecPausedState(true);
    cameraRef.current?.toggleRecordingAsync().catch(() => { recPaused.current = false; setRecPausedState(false); });
  };
  // Resume picks up the same line: the partner's is replayed (a retry after
  // a failed clip), yours listened for again.
  const resume = () => {
    const s = takeRef.current.line;
    if (!send({ type: 'RESUME', mine: linesRef.current[s].mine })) return;
    unpauseRecording();
    enterLine(s);
  };
  // Stop finalizes the file; the review opens when the camera hands it over.
  const finishTake = () => {
    void silenceScene();
    void endSession();
    if (recPaused.current) { recPaused.current = false; setRecPausedState(false); }
    diag('recording.stop_requested', { run: runId.current });
    cameraRef.current?.stopRecording();
  };
  const stop = () => { if (send({ type: 'FINISH' })) finishTake(); };

  // Leaving the app mid-take: the OS pauses the partner's audio and stops the
  // camera, so the scene pauses too; CameraX / AVFoundation finalize what was
  // recorded, which opens in review. The notification shade and Quick
  // Settings don't background the app, so a take carries on through them.
  useEffect(() => {
    // The recognizer stops too (the OS cuts background mic access); the next
    // line of yours starts a fresh one.
    const sub = AppState.addEventListener('change', (st) => { if (st === 'background') { pause(); void endSession(); } });
    return () => sub.remove();
  }, []);
  const openAids = () => { aidsOpenRef.current = true; setAidsOpen(true); pause(); };
  const closeAids = () => { aidsOpenRef.current = false; setAidsOpen(false); };

  const flip = () => {
    // Android rebinds the camera and reports ready again; iOS switches the
    // device inside the running session and never re-fires onCameraReady.
    const toggle = () => { if (Platform.OS === 'android') setCameraReady(false); setFacing((f) => (f === 'front' ? 'back' : 'front')); };
    if (!takeControls(takeRef.current.state).flip) return;
    if (!recordingRef.current) { toggle(); return; }
    pause();
    Alert.alert('Flip camera?', 'Switching cameras ends this recording. A new take starts from this line after a short count-in.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Flip & restart',
        onPress: () => {
          const from = takeRef.current.line;
          recToken.current += 1;
          void endSession();
          cameraRef.current?.stopRecording();
          setRecording(false);
          skipped.current = [];
          rollFrom.current = from;
          startedRef.current = false;
          send({ type: 'RESET', line: from });
          toggle();
          setRoll((n) => n + 1);
        },
      },
    ]);
  };
  // Android back / swipe-back mid-take goes through the same "Stop this
  // take?" question as the Back button, instead of silently dropping the take.
  useEffect(() => navigation.addListener('beforeRemove', (e) => {
    if (!recordingRef.current || discard.current) return;
    e.preventDefault();
    Alert.alert('Stop this take?', 'This take is discarded.', [
      { text: 'Keep recording', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => { discard.current = true; silenceScene(); cameraRef.current?.stopRecording(); navigation.dispatch(e.data.action); } },
    ]);
  }), [navigation]);
  // Mid-take, the beforeRemove guard above asks first; unmounting stops the rest.
  const close = () => navigation.goBack();

  // ── Render ──
  if (camPerm && micPerm && !granted) {
    return (
      <SafeAreaView style={styles.safe}>
        <StatusBar style="light" />
        <View style={styles.center}>
          <Icon name="videoOff" size={40} color={stageSurfaces.onDarkSubtle} />
          <Text style={styles.permTitle}>Enable your camera & mic to record a self-tape.</Text>
          <Text style={styles.permText}>Record yourself on camera while your AI scene partner reads the other roles live.</Text>
          <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => void askForAccess()} style={styles.primary} accessibilityRole="button">
            <Text style={{ ...fonts.bold, fontSize: 14, color: palette.white }}>
              {(camPerm && !camPerm.canAskAgain) || (micPerm && !micPerm.canAskAgain) ? 'Open Settings' : 'Enable Camera & Mic'}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => navigation.goBack()} style={{ minHeight: 44, justifyContent: 'center' }} accessibilityRole="button">
            <Text style={{ ...fonts.semibold, fontSize: 13, color: stageSurfaces.onDarkSubtle }}>Back to the script</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const { state, line } = take;
  const controls = takeControls(state);
  const inScene = state === 'user-line' || state === 'partner-line' || state === 'paused';
  const current = lines[line];
  const stageCopy: Record<Exclude<Stage, null>, [string, string]> = {
    checking: ['Checking your credits…', 'Making sure this scene can run before anything starts recording.'],
    camera: ['Turning on your camera…', 'If your phone asks for permission, choose Allow.'],
    voices: ['Getting your scene partner ready…', 'Their lines are being generated now, so the scene plays without pauses.'],
  };
  // A black screen is never left unexplained: until the camera is up (first
  // start, a restart, an Android flip) the stage says so.
  const showStage: Exclude<Stage, null> | null =
    stage === 'camera' && prep ? 'voices' : stage ?? (granted && !cameraReady && !recording && countdown === null ? 'camera' : null);
  // Says what is really happening: never "speaking" before sound plays, never
  // "listening" before a mic source is live.
  const status =
    state === 'user-line'
      ? { label: activity === 'speaking' ? 'Your line · hearing you' : activity === 'listening' ? 'Your line · listening' : 'Your line · get ready…', bg: palette.blue }
    : state === 'partner-line' ? { label: activity === 'playing' ? 'Partner speaking' : 'Partner getting ready…', bg: 'rgba(8,145,178,0.85)' }
    : state === 'paused' ? { label: partnerError ? 'Partner audio didn’t play' : 'Paused', bg: 'rgba(180,83,9,0.9)' }
    : state === 'completing' ? { label: 'Saving take…', bg: 'rgba(255,255,255,0.18)' }
    : null;

  return (
    <View style={styles.safe}>
      <StatusBar style="light" />
      {granted ? (
        // The preview is mirrored by the OS; the file is not (as on the web).
        // 720p at 2.5 Mbps matches the web's recorder: smaller uploads, and
        // less encoder load next to recognition on mid-range phones.
        <CameraView
          key={camKey}
          ref={cameraRef}
          style={StyleSheet.absoluteFill}
          facing={facing}
          mode="video"
          videoQuality="720p"
          videoBitrate={2_500_000}
          onCameraReady={() => { camRetries.current = 0; setCameraReady(true); }}
          onMountError={(e) => cameraFailed(e.message)}
        />
      ) : null}
      {recording ? <FloatingMark /> : null}

      <SafeAreaView style={styles.chrome}>
        <View style={styles.topRow}>
          <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={close} hitSlop={8} accessibilityRole="button" accessibilityLabel="Back to script" style={styles.chip}>
            <Icon name="back" size={15} color={palette.white} />
            <Text style={styles.chipText}>Back</Text>
          </TouchableOpacity>
        </View>

        {/* The web's floating marks: a red REC pill and the scene status. */}
        {status || recording ? (
          <View style={styles.markRow} pointerEvents="box-none">
            {recording ? (
              <View style={[styles.mark, { backgroundColor: 'rgba(220,38,38,0.92)' }]}>
                {recPausedState || state === 'paused' ? <View style={styles.markDot} /> : <Pulse />}
                <RecTimer getMs={takeMs} paused={recPausedState} />
              </View>
            ) : null}
            {status ? (
              // Long-press opens the audio diagnostics (for testers); a tap does nothing.
              <Pressable onLongPress={() => setDiagOpen(true)} delayLongPress={800} style={[styles.mark, { backgroundColor: status.bg }]} accessibilityLiveRegion="polite">
                <Text style={styles.markText}>
                  {status.label}
                  {lines.length ? <Text style={{ opacity: 0.7, ...fonts.regular }}>  ·  {Math.min(line + 1, lines.length)}/{lines.length}</Text> : null}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {camError ? (
          <View style={styles.center}>
            <Icon name="videoOff" size={36} color={stageSurfaces.onDarkSubtle} />
            <Text style={styles.stageTitle}>We couldn’t start your camera</Text>
            <Text style={styles.stageBody}>{camError} Close other apps that might be using it, then try again.</Text>
            <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={() => remountCamera(true)} style={styles.primary} accessibilityRole="button">
              <Text style={styles.primaryText}>Try again</Text>
            </TouchableOpacity>
          </View>
        ) : showStage ? (
          <View style={styles.center}>
            <ActivityIndicator color={palette.cyanBright} />
            <Text style={styles.stageTitle}>{stageCopy[showStage][0]}</Text>
            <Text style={styles.stageBody}>{stageCopy[showStage][1]}</Text>
            {prep && prep.total ? <Text style={styles.stageBody}>Preparing voices… {prep.done} / {prep.total}</Text> : null}
          </View>
        ) : countdown !== null ? (
          <View style={styles.center} pointerEvents="none" accessibilityLiveRegion="assertive" accessibilityLabel={`Recording starts in ${countdown}`}>
            <Text style={styles.countLabel}>Recording starts in</Text>
            <Text style={styles.count}>{countdown}</Text>
          </View>
        ) : partnerError ? (
          <View style={styles.center} accessibilityLiveRegion="polite">
            <Icon name="speakerOff" size={30} color={palette.white} />
            <Text style={styles.stageTitle}>Your partner’s line didn’t play</Text>
            <Text style={styles.stageBody}>The audio couldn’t start on this device. Tap Try again to replay it, or Skip line to carry on without it.</Text>
          </View>
        ) : state === 'completing' ? (
          <View style={styles.center} pointerEvents="none">
            <ActivityIndicator color={palette.white} />
            <Text style={styles.stageTitle}>Saving your take…</Text>
          </View>
        ) : inScene && ps.captions && current ? (
          <Teleprompter
            prev={lines[line - 1]}
            current={current}
            next={lines[line + 1]}
            partnerSpeaking={state === 'partner-line' && activity === 'playing'}
            settings={ps}
            spoken={spoken}
            onPosition={(position) => updatePs({ position })}
          />
        ) : (
          <View style={{ flex: 1 }} pointerEvents="none" />
        )}

        {/* One bar, same layout in every state: controls are disabled, never
            swapped for unrelated ones. Stop sits in the middle; Pause and
            Resume share a slot because they are one toggle. */}
        {!showStage && !camError && state !== 'ready' && state !== 'completed' ? (
          <View style={styles.controls}>
            <Ctl icon="flip" label="Flip" onPress={flip} enabled={controls.flip} />
            {controls.resume ? (
              <Ctl icon={partnerError ? 'redo' : 'playFill'} label={partnerError ? 'Try again' : 'Resume'} onPress={resume} enabled primary />
            ) : (
              <Ctl icon="pauseFill" label="Pause" onPress={pause} enabled={controls.pause} />
            )}
            <TouchableOpacity
              activeOpacity={PRESS_OPACITY}
              onPress={stop}
              disabled={!controls.stop}
              accessibilityRole="button"
              accessibilityLabel="Stop and save take"
              accessibilityState={{ disabled: !controls.stop }}
              style={[styles.recOuter, !controls.stop && styles.disabled]}
            >
              {state === 'completing' ? <ActivityIndicator color={palette.white} /> : <View style={styles.recInner} />}
            </TouchableOpacity>
            <Ctl icon="skip" label={partnerError ? 'Skip line' : 'Next line'} onPress={() => nextLine(line)} enabled={controls.next || (state === 'paused' && partnerError)} />
            <Ctl icon="text" label="Script" onPress={openAids} enabled={state !== 'completing'} />
          </View>
        ) : null}
      </SafeAreaView>

      <DiagSheet open={diagOpen} onClose={() => setDiagOpen(false)} />
      <Modal visible={aidsOpen} transparent animationType="slide" onRequestClose={closeAids} statusBarTranslucent navigationBarTranslucent>
        <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={closeAids} accessibilityLabel="Close teleprompter settings" />
        <View style={styles.aids}>
          {/* Bottom inset: the last setting must clear the gesture bar / 3-button nav. */}
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 20 + insets.bottom, gap: 16 }}>
            <View>
              <Text style={styles.aidsTitle}>Teleprompter</Text>
              <Text style={styles.aidsHelp}>How the script looks over your camera. Saved for next time — it never changes your recording. Drag the bar on the script to move it.</Text>
            </View>
            <Aid label="Position" help="Where the script sits. Bottom keeps it off your face." options={[['0', 'Top'], ['0.5', 'Middle'], ['1', 'Bottom']]} value={String(ps.position <= 0.25 ? 0 : ps.position >= 0.75 ? 1 : 0.5)} onPick={(v) => updatePs({ position: Number(v) })} />
            <Aid label="Display" help="Compact shows only the current line, smaller, in a tighter box." options={[['standard', 'Standard'], ['compact', 'Compact']]} value={ps.compact ? 'compact' : 'standard'} onPick={(v) => updatePs({ compact: v === 'compact' })} />
            <Aid label="Text size" help="How large the lines appear." options={[['0.85', 'S'], ['1', 'M'], ['1.25', 'L'], ['1.5', 'XL']]} value={String(ps.textScale)} onPick={(v) => updatePs({ textScale: Number(v) })} />
            <Aid label="Background" help="How dark the box behind the script is." options={[['low', 'Light'], ['medium', 'Medium'], ['high', 'Dark']]} value={ps.opacity} onPick={(v) => updatePs({ opacity: v as PrompterSettings['opacity'] })} />
            <Aid label="Context" help="Show the line before and the line after, faded, around the current one." options={[['both', 'Show'], ['none', 'Hide']]} value={ps.context} onPick={(v) => updatePs({ context: v as PrompterSettings['context'] })} />
            <Aid label="Cue level" help="How much of your lines to show — full text, a first-word cue, or hidden to test memory." options={[['full', 'Full'], ['cue', 'Cue'], ['hide', 'Hide']]} value={ps.cueMode} onPick={(v) => updatePs({ cueMode: v as PrompterSettings['cueMode'] })} />
            <Aid label="Mirror" help="Flips the text for teleprompter glass / reflector rigs." options={[['off', 'Off'], ['on', 'On']]} value={ps.mirror ? 'on' : 'off'} onPick={(v) => updatePs({ mirror: v === 'on' })} />
            <Aid label="Script" help="Hide the script for a clean frame." options={[['on', 'Show'], ['off', 'Hide']]} value={ps.captions ? 'on' : 'off'} onPick={(v) => updatePs({ captions: v === 'on' })} />
            <TouchableOpacity activeOpacity={PRESS_OPACITY} onPress={closeAids} style={[styles.primary, { alignSelf: 'stretch' }]} accessibilityRole="button">
              <Text style={styles.primaryText}>Done</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

// The REC clock ticks on its own, so the camera screen doesn't re-render
// four times a second for it.
function RecTimer({ getMs, paused }: { getMs: () => number; paused: boolean }) {
  const [ms, setMs] = useState(getMs());
  useEffect(() => {
    setMs(getMs());
    if (paused) return;
    const id = setInterval(() => setMs(getMs()), 250);
    return () => clearInterval(id);
  }, [paused]);
  return (
    <Text style={styles.markText} accessibilityLabel={`Recording, ${fmt(ms)}${paused ? ', paused' : ''}`}>
      REC <Text style={{ ...fonts.regular }}>{fmt(ms)}</Text>{paused ? '  ❚❚' : ''}
    </Text>
  );
}

// A control in the bottom bar: icon over label, 56 pt tall, dimmed when not
// available rather than swapped for a different control.
function Ctl({ icon, label, onPress, enabled, primary }: { icon: IconName; label: string; onPress: () => void; enabled: boolean; primary?: boolean }) {
  return (
    <TouchableOpacity
      activeOpacity={PRESS_OPACITY}
      onPress={onPress}
      disabled={!enabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !enabled }}
      style={[styles.ctl, primary && styles.ctlPrimary, !enabled && styles.disabled]}
    >
      <Icon name={icon} size={19} color={palette.white} />
      <Text style={styles.ctlText} numberOfLines={1}>{label}</Text>
    </TouchableOpacity>
  );
}

// The web's self-tape watermark: "Reherza" at 55% white, hopping between the
// frame's corners every 4–6 s while recording (web: drawn into the frame at
// these fractions). Here it floats over the preview; the file is unmarked,
// as TakeReview reports (watermarkBurnedIn: false).
const MARK_SPOTS = [
  { x: 0.06, y: 0.93, align: 'start' },
  { x: 0.94, y: 0.93, align: 'end' },
  { x: 0.06, y: 0.08, align: 'start' },
  { x: 0.94, y: 0.08, align: 'end' },
] as const;
function FloatingMark() {
  const { width, height } = useWindowDimensions();
  const [spot, setSpot] = useState(0);
  useEffect(() => {
    let id: ReturnType<typeof setTimeout>;
    const hop = () => { setSpot((n) => (n + 1) % MARK_SPOTS.length); id = setTimeout(hop, 4000 + Math.random() * 2000); };
    id = setTimeout(hop, 4000 + Math.random() * 2000);
    return () => clearTimeout(id);
  }, []);
  const p = MARK_SPOTS[spot];
  const size = Math.max(14, Math.round(Math.min(width, height) * 0.045));
  const edge = p.align === 'start' ? { left: p.x * width } : { right: (1 - p.x) * width };
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text style={[styles.floatingMark, edge, { top: p.y * height - size * 0.6, fontSize: size, textShadowRadius: size * 0.3 }]}>Reherza</Text>
    </View>
  );
}

// The web's `animate-pulse` dot; holds still under Reduce Motion.
function Pulse() {
  const reduceMotion = useReduceMotion();
  const v = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reduceMotion) { v.setValue(1); return; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 0.35, duration: 700, useNativeDriver: true }),
      Animated.timing(v, { toValue: 1, duration: 700, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [v, reduceMotion]);
  return <Animated.View style={[styles.markDot, { opacity: v }]} />;
}

function Aid({ label, help, options, value, onPick }: { label: string; help: string; options: Array<[string, string]>; value: string; onPick: (v: string) => void }) {
  return (
    <View>
      <Text style={{ ...fonts.bold, fontSize: 13.5, color: palette.white }}>{label}</Text>
      <Text style={styles.aidsHelp}>{help}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
        {options.map(([v, l]) => (
          <TouchableOpacity activeOpacity={PRESS_OPACITY} key={v} onPress={() => onPick(v)} accessibilityRole="button" accessibilityState={{ selected: v === value }} style={[styles.aidOpt, v === value && { backgroundColor: palette.blue, borderColor: palette.blue }]}>
            <Text style={{ ...fonts.semibold, fontSize: 12.5, color: palette.white }}>{l}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: stageSurfaces.bg },
  chrome: { ...StyleSheet.absoluteFill },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 12 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, marginTop: 8 },
  chip: { ...controlChip, backgroundColor: 'rgba(0,0,0,0.45)' },
  chipText: { ...fonts.semibold, fontSize: 13, color: palette.white },
  markRow: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10, marginBottom: 8, paddingHorizontal: 16 },
  mark: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: radii.pill, paddingHorizontal: 12, paddingVertical: 5 },
  markText: { ...fonts.semibold, fontSize: 12.5, color: palette.white },
  floatingMark: { position: 'absolute', ...fonts.bold, color: 'rgba(255,255,255,0.55)', textShadowColor: 'rgba(0,0,0,0.45)', textShadowOffset: { width: 0, height: 0 } },
  markDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: palette.white },
  stageTitle: { ...fonts.heavy, fontSize: 20, color: palette.white, textAlign: 'center' },
  stageBody: { ...fonts.regular, fontSize: 13.5, lineHeight: 20, color: stageSurfaces.onDarkMuted, textAlign: 'center' },
  countLabel: { ...fonts.semibold, fontSize: 13, letterSpacing: 0.5, color: 'rgba(255,255,255,0.8)', textShadowColor: 'rgba(0,0,0,0.5)', textShadowRadius: 4 },
  count: { ...fonts.heavy, fontSize: 88, color: 'rgba(255,255,255,0.92)', letterSpacing: -3, textShadowColor: 'rgba(0,0,0,0.45)', textShadowRadius: 8 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 9, paddingTop: 10, paddingBottom: 12 },
  // Flexible up to 72 pt, so five controls fit a 320 dp phone without clipping.
  ctl: { flex: 1, maxWidth: 72, marginHorizontal: 3, minHeight: 56, borderRadius: radii.card, alignItems: 'center', justifyContent: 'center', gap: 3, backgroundColor: 'rgba(0,0,0,0.45)' },
  ctlPrimary: { backgroundColor: palette.blue },
  ctlText: { ...fonts.semibold, fontSize: 11, color: palette.white },
  disabled: { opacity: 0.35 },
  primary: { minHeight: 48, paddingHorizontal: 26, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.blue, borderRadius: radii.pill },
  primaryText: { ...fonts.bold, fontSize: 15, color: palette.white },
  recOuter: { width: 68, height: 68, marginHorizontal: 6, borderRadius: 34, borderWidth: 4, borderColor: palette.white, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.25)' },
  recInner: { width: 26, height: 26, borderRadius: 6, backgroundColor: RED_DOT },
  permTitle: { ...fonts.heavy, fontSize: 20, color: palette.white, textAlign: 'center' },
  permText: { ...fonts.regular, fontSize: 14, lineHeight: 21, color: stageSurfaces.onDarkMuted, textAlign: 'center' },
  aids: { backgroundColor: stageSurfaces.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '80%' },
  aidsTitle: { ...fonts.heavy, fontSize: 18, color: palette.white },
  aidsHelp: { ...fonts.regular, fontSize: 12.5, lineHeight: 18, color: stageSurfaces.onDarkMuted, marginTop: 3 },
  aidOpt: { ...controlChip, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)' },
});
