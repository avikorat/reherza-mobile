import {
  AudioContext, AudioManager, AudioRecorder, decodeAudioData, FileDirectory, FileFormat, FilePreset,
  type AudioBuffer, type AudioBufferSourceNode,
} from 'react-native-audio-api';
import { diag, type DiagFields } from './diag';
import { leadingSilenceSeconds } from './pcm';

// The scene's audio engine: partner playback and mic capture on one native
// audio stack (react-native-audio-api), instead of a fresh expo-audio player
// per line and a separate recorder.
//
// Why: a new player per line meant creating it and decoding the MP3 after the
// line was already on screen, then playing the clip's leading silence; and a
// player and a recognizer each managing audio focus fought over it. Here the
// next clips are decoded while the actor is still speaking, their leading
// silence is skipped, and start() on a running context is immediate.
// The mic delivers raw 20 ms frames — true loudness for endpointing (the web
// reads raw samples too) — and, in the Rehearsal Room, writes the line's m4a
// for scoring from that same capture, so there is one recorder, not two.

export type ClipEnd = 'ended' | 'stopped' | 'interrupted' | 'error';

// ── Session ──────────────────────────────────────────────────────────────
// iOS: play-and-record with the speaker as default output (otherwise playback
// goes to the earpiece while the mic is open), Bluetooth allowed. Next to the
// camera the mode is videoRecording, which AVCaptureSession also uses.
// Android has no session; the engine plays on the media stream.
let sessionMode: 'rehearsal' | 'selftape' | null = null;
export function configureSession(mode: 'rehearsal' | 'selftape'): void {
  if (sessionMode === mode) return;
  sessionMode = mode;
  try {
    AudioManager.setSystemOptions({
      ios: {
        category: 'playAndRecord',
        mode: mode === 'selftape' ? 'videoRecording' : 'default',
        options: ['defaultToSpeaker', 'allowBluetoothHFP', 'allowBluetoothA2DP', 'duckOthers'],
      },
    });
    AudioManager.observeAudioInterruptions(true);
  } catch (e) {
    diag('engine.session_failed', { message: e instanceof Error ? e.message : String(e) });
  }
}

// ── Playback ─────────────────────────────────────────────────────────────
let ctx: AudioContext | null = null;
const getCtx = () => (ctx ??= new AudioContext({ latencyHint: 'interactive' }));

interface Prepared { buffer: AudioBuffer; offset: number }
// Decoded clips by uri. A few lines ahead is plenty; decoded audio is large
// (a 5 s line ≈ 1 MB), so the oldest are dropped.
const decoded = new Map<string, Promise<Prepared>>();
const MAX_DECODED = 6;

/** Decode a clip ahead of time (idempotent). Safe to call and forget. */
export function prepareClip(uri: string): Promise<Prepared> {
  const hit = decoded.get(uri);
  if (hit) { decoded.delete(uri); decoded.set(uri, hit); return hit; }
  const p = decodeAudioData(uri, getCtx().sampleRate).then((buffer) => {
    const offset = leadingSilenceSeconds(buffer.getChannelData(0), buffer.sampleRate);
    diag('engine.decoded', { seconds: Math.round(buffer.duration * 100) / 100, leadMs: Math.round(offset * 1000) });
    return { buffer, offset };
  });
  p.catch(() => decoded.delete(uri));
  decoded.set(uri, p);
  while (decoded.size > MAX_DECODED) decoded.delete(decoded.keys().next().value as string);
  return p;
}

let current: { source: AudioBufferSourceNode; settle: (e: ClipEnd) => void } | null = null;
let playOp = 0;

/**
 * Play a clip. Resolves when it ends, is stopped, is interrupted (a call, the
 * OS taking audio) or fails — never left pending. `onStart` fires when the
 * source starts on a running context, i.e. when it is actually audible.
 */
export async function playClip(uri: string, onStart?: () => void, tag: DiagFields = {}): Promise<ClipEnd> {
  stopPlayback();
  const op = ++playOp;
  diag('tts.play.requested', { op, engine: 'audio-api', ...tag });
  let prepared: Prepared;
  try {
    prepared = await prepareClip(uri);
  } catch (e) {
    diag('tts.play.failed', { op, ...tag, stage: 'decode', message: e instanceof Error ? e.message : String(e) });
    return 'error';
  }
  if (op !== playOp) return 'stopped';
  const c = getCtx();
  try {
    if (c.state !== 'running') await c.resume();
  } catch {}
  if (op !== playOp) return 'stopped';
  return new Promise<ClipEnd>((resolve) => {
    let settled = false;
    const source = c.createBufferSource();
    const settle = (end: ClipEnd) => {
      if (settled) return;
      settled = true;
      if (current?.source === source) current = null;
      source.onended = null;
      if (end !== 'ended') { try { source.stop(); } catch {} }
      try { source.disconnect(); } catch {}
      diag(end === 'ended' ? 'tts.play.completed' : `tts.play.${end}`, { op, ...tag });
      resolve(end);
    };
    source.buffer = prepared.buffer;
    source.connect(c.destination);
    source.onended = () => settle('ended');
    current = { source, settle };
    try {
      source.start(0, prepared.offset);
      diag('tts.play.started', { op, ...tag, skippedLeadMs: Math.round(prepared.offset * 1000) });
      onStart?.();
    } catch (e) {
      diag('tts.play.failed', { op, ...tag, stage: 'start', message: e instanceof Error ? e.message : String(e) });
      settle('error');
    }
  });
}

export function stopPlayback(): void {
  playOp += 1;
  current?.settle('stopped');
  current = null;
}

// A call or another app taking the audio: whatever is playing ends as
// 'interrupted' (the scene pauses on that line; Resume replays it).
let interruptionSub: { remove: () => void } | null = null;
function watchInterruptions() {
  if (interruptionSub) return;
  try {
    interruptionSub = AudioManager.addSystemEventListener('interruption', (e) => {
      diag('engine.interruption', { type: String(e.type) });
      if (String(e.type).toLowerCase().includes('began')) current?.settle('interrupted');
    }) ?? null;
  } catch {}
}

// ── Mic ──────────────────────────────────────────────────────────────────
export const MIC_SAMPLE_RATE = 16000;
const FRAME_SAMPLES = 320; // 20 ms at 16 kHz

export interface MicHandle {
  /** Stops capture; with a file, resolves to its uri, size and duration. */
  stop(): Promise<{ uri: string; bytes: number; durationMs: number } | null>;
}

let recorder: AudioRecorder | null = null;
let micBusy: Promise<unknown> = Promise.resolve();

/**
 * Start the mic. `onFrame` gets 20 ms Float32 frames for as long as it runs.
 * `fileName` also writes an m4a of the capture (the Rehearsal Room's scoring
 * clip). One recorder is reused: creating one per line is slow, and a new
 * capture waits for the previous one to have fully stopped.
 */
export async function startMic(onFrame: (samples: Float32Array, sampleRate: number) => void, fileName?: string): Promise<MicHandle> {
  await micBusy;
  watchInterruptions();
  recorder ??= new AudioRecorder();
  const r = recorder;
  if (fileName) {
    r.enableFileOutput({ format: FileFormat.M4A, preset: FilePreset.Medium, directory: FileDirectory.Cache, fileName, channelCount: 1 });
  } else {
    await r.disableFileOutput();
  }
  const ok = r.onAudioReady({ sampleRate: MIC_SAMPLE_RATE, bufferLength: FRAME_SAMPLES, channelCount: 1 }, (e) => {
    onFrame(e.buffer.getChannelData(0), e.buffer.sampleRate);
  });
  if (ok.status !== 'success') throw new Error(`mic-callback: ${ok.message ?? ok.status}`);
  const started = await r.start();
  if (started.status !== 'success') { r.clearOnAudioReady(); throw new Error(`mic-start: ${started.message ?? started.status}`); }
  diag('mic.started', { file: !!fileName });
  let stopped = false;
  return {
    stop: () => {
      if (stopped) return Promise.resolve(null);
      stopped = true;
      const done = (async () => {
        r.clearOnAudioReady();
        const res = await r.stop();
        diag('mic.stopped', { ok: res.status === 'success' });
        if (res.status !== 'success' || !fileName) return null;
        const path = res.paths[0];
        if (!path) return null;
        return {
          uri: path.startsWith('file://') ? path : `file://${path}`,
          bytes: Math.round(res.size * 1024 * 1024),
          durationMs: Math.round(res.duration * 1000),
        };
      })();
      micBusy = done.catch(() => null);
      return done;
    },
  };
}

/** Release everything when a scene screen closes. */
export async function closeEngine(): Promise<void> {
  stopPlayback();
  decoded.clear();
  sessionMode = null;
  interruptionSub?.remove();
  interruptionSub = null;
  await micBusy;
  try { await ctx?.suspend(); } catch {}
}
