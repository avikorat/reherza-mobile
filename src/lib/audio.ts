import {
  AudioModule,
  RecordingPresets,
  createAudioPlayer,
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  type AudioPlayer,
  type AudioRecorder,
} from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import { AppState, Platform } from 'react-native';
import { diag, type DiagFields } from './diag';
import { readClipStatus, stallVerdict } from './clipWatch';
import { base64Bytes, inspectAudio } from './audioFormat';

// ── Audio session ─────────────────────────────────────────────────────────
// The mode is flipped per turn: playback for the partner's line, record for
// yours. Left in record mode, iOS routes playback to the earpiece. The flip
// is skipped when already in the wanted mode, unless forced: next to the
// camera, the capture session and the recognizer reconfigure the iOS audio
// session behind this cache, which can leave playback on the earpiece.
let recordMode: boolean | null = null;

async function setMode(record: boolean, force = false): Promise<void> {
  if (recordMode === record && !force) return;
  recordMode = record;
  await setAudioModeAsync({
    allowsRecording: record,
    playsInSilentMode: true,
    shouldPlayInBackground: false,
    interruptionMode: 'duckOthers',
    shouldRouteThroughEarpiece: false,
  });
}

export async function leaveRehearsalAudioMode(): Promise<void> {
  recordMode = null;
  try { preloaded?.player.remove(); } catch {}
  preloaded = null;
  await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
}

// ── Permission ────────────────────────────────────────────────────────────
export type MicPermission = 'granted' | 'denied' | 'undetermined';

const toState = (p: { granted: boolean; canAskAgain: boolean }): MicPermission =>
  p.granted ? 'granted' : p.canAskAgain ? 'undetermined' : 'denied';

export async function micPermission(): Promise<MicPermission> {
  return toState(await getRecordingPermissionsAsync());
}

export async function ensureMicPermission(): Promise<MicPermission> {
  return toState(await requestRecordingPermissionsAsync());
}

// ── Playback ──────────────────────────────────────────────────────────────
/** A short stable key for a clip's content, so a changed line or voice gets a new file. */
export const clipKey = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };

// The extension tells the player what's inside (iOS goes by it). It comes
// from the payload's own bytes; the declared MIME type is only the fallback,
// defaulting to audio/mpeg as the web does.
const extFromMime = (mime?: string) => {
  const m = (mime || 'audio/mpeg').toLowerCase();
  return m.includes('wav') ? 'wav' : m.includes('ogg') ? 'ogg' : m.includes('mp4') || m.includes('aac') || m.includes('m4a') ? 'm4a' : 'mp3';
};

/** Write a TTS payload to the cache; returns the file uri.
 *  - The real format is read from the bytes (see audioFormat), logged next to
 *    the declared type, and decides the extension.
 *  - A WAV header with a streaming encoder's placeholder sizes — which the web
 *    plays and native players don't — is repaired before writing.
 *  - A file already there is reused only if it is this payload (same size): a
 *    partial write from an interrupted run, or an older clip under the same
 *    key, would otherwise be replayed silently forever. Empty audio is refused. */
export async function cacheClip(key: string, audioBase64: string, mimeType?: string, dir = FileSystem.cacheDirectory): Promise<string> {
  // A data: URI or line breaks around the base64 would break native decoding.
  const raw = (audioBase64 || '').replace(/^data:[^,]*,/, '').replace(/\s+/g, '');
  if (!raw) throw new Error('empty-audio');
  const info = inspectAudio(raw);
  diag('tts.audio', {
    key, declared: mimeType ?? null, container: info.container, bytes: info.bytes,
    rate: info.wav?.sampleRate, channels: info.wav?.channels, bits: info.wav?.bitsPerSample, wavFormat: info.wav?.format,
    dataSize: info.wav?.dataSize, fixes: info.fixes.join(', ') || undefined,
  });
  const payload = info.fixedBase64 ?? raw;
  const ext = info.container !== 'unknown' ? info.container : extFromMime(mimeType);
  const uri = dir === FileSystem.cacheDirectory ? `${dir}rz-${key}.${ext}` : `${dir}${key}.${ext}`;
  const fileInfo = await FileSystem.getInfoAsync(uri);
  if (!fileInfo.exists || fileInfo.size !== base64Bytes(payload)) {
    await FileSystem.writeAsStringAsync(uri, payload, { encoding: FileSystem.EncodingType.Base64 });
  }
  return uri;
}

let currentPlayer: AudioPlayer | null = null;
let settleCurrent: ((end: ClipEnd) => void) | null = null;

/** How a clip's playback ended. 'interrupted': it had started and the OS
 *  stopped it (a call, an alarm, another app taking audio focus). 'error':
 *  the player couldn't play the file at all. */
export type ClipEnd = 'ended' | 'stopped' | 'interrupted' | 'error';

// The partner's next line is loaded while the actor is still speaking (the
// web's prepare()), so it starts the moment the turn ends instead of after a
// player is created and the file decoded. One clip is held at a time.
let preloaded: { uri: string; player: AudioPlayer } | null = null;

export function preloadClip(uri: string): void {
  if (preloaded?.uri === uri) return;
  try { preloaded?.player.remove(); } catch {}
  try { preloaded = { uri, player: createAudioPlayer({ uri }, { updateInterval: 100 }) }; } catch { preloaded = null; }
}

// A clip that hasn't audibly started this long after play() is treated as
// stuck (loading never finished, play refused, focus never granted) and is
// retried on a fresh player; after the last attempt it ends as 'error'.
const START_TIMEOUT_MS = 3000;
const MAX_ATTEMPTS = 3;
let playOp = 0;

/**
 * Play a cached clip. Resolves when playback ends, is stopped, is interrupted
 * by the OS, or fails — never left pending. `onStart` fires once, when audio
 * is actually playing (not when play() was merely called), so a screen can
 * say "speaking" only then.
 * `whileRecording` keeps the session in record mode — the Studio plays the
 * partner while the camera records, and leaving record mode would cut its audio.
 */
export async function playClip(uri: string, whileRecording = false, onStart?: () => void, tag: DiagFields = {}): Promise<ClipEnd> {
  await stopPlayback();
  const op = ++playOp;
  diag('tts.play.requested', { op, ...tag });
  // Forced only on iOS, where the camera and recognizer change the session
  // behind the cache; on Android it would be a native round trip per line.
  await setMode(whileRecording, whileRecording && Platform.OS === 'ios');
  if (op !== playOp) return 'stopped';
  let started = false;
  const startedOnce = () => { if (started) return; started = true; diag('tts.play.started', { op, ...tag }); onStart?.(); };
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const end = await playOnce(uri, attempt === 1, startedOnce, op, attempt, tag);
    if (op !== playOp && end !== 'ended') return 'stopped';
    if (end !== 'retry') {
      diag(end === 'ended' ? 'tts.play.completed' : `tts.play.${end}`, { op, attempt, ...tag });
      return end;
    }
    diag('tts.play.retry', { op, attempt, ...tag });
  }
  diag('tts.play.failed', { op, ...tag });
  return 'error';
}

/** One attempt on one player. 'retry': it never started, or the player errored. */
function playOnce(uri: string, allowWarm: boolean, onStart: () => void, op: number, attempt: number, tag: DiagFields): Promise<ClipEnd | 'retry'> {
  const warm = allowWarm && preloaded?.uri === uri ? preloaded.player : null;
  if (warm) preloaded = null;
  let player: AudioPlayer;
  try {
    player = warm ?? createAudioPlayer({ uri }, { updateInterval: 100 });
  } catch (e) {
    diag('tts.player.create_failed', { op, attempt, ...tag, message: e instanceof Error ? e.message : String(e) });
    return Promise.resolve('retry');
  }
  currentPlayer = player;
  return new Promise((resolve) => {
    let seenPlaying = false;
    let resumed = false;
    let settled = false;
    let stall: ReturnType<typeof setTimeout> | undefined;
    const done = (end: ClipEnd | 'retry') => {
      if (settled) return;
      settled = true;
      clearTimeout(stall);
      clearTimeout(startWatch);
      sub.remove();
      if (currentPlayer === player) currentPlayer = null;
      if (settleCurrent === settle) settleCurrent = null;
      try { player.remove(); } catch {}
      resolve(end);
    };
    const settle = (end: ClipEnd) => done(end);
    settleCurrent = settle;
    // Never started: a stuck player, not a slow one.
    const startWatch = setTimeout(() => { if (!seenPlaying) { diag('tts.play.no_start', { op, attempt, ...tag }); done('retry'); } }, START_TIMEOUT_MS);
    // Paused after it had started, and not buffering. A brief focus grab while
    // the app is in front gets one resume; a real interruption (a call, the
    // app leaving) stops it again and ends as 'interrupted'.
    const verdict = () => {
      stall = undefined;
      if (stallVerdict(resumed, AppState.currentState === 'active') === 'resume') {
        resumed = true;
        diag('tts.play.focus_lost_resume', { op, attempt, ...tag });
        try { player.play(); } catch {}
        stall = setTimeout(() => done('interrupted'), 1500);
        return;
      }
      done('interrupted');
    };
    const sub = player.addListener('playbackStatusUpdate', (st) => {
      if (currentPlayer !== player) return;
      const action = readClipStatus(seenPlaying, !!stall, st);
      if (action.kind === 'end') {
        if (st.error) diag('tts.player.error', { op, attempt, ...tag, message: String(st.error) });
        done(action.end);
      } else if (action.kind === 'started' || action.kind === 'playing') {
        if (action.kind === 'started') { seenPlaying = true; clearTimeout(startWatch); onStart(); }
        clearTimeout(stall);
        stall = undefined;
      } else if (action.kind === 'arm-stall') {
        // A natural end can report "not playing" a moment before "finished",
        // so the verdict waits briefly.
        stall = setTimeout(verdict, 400);
      }
    });
    try { player.play(); } catch { done('retry'); }
  });
}

// Back-compat for ScriptDetail's voice preview.
export async function playBase64(audioBase64: string, mimeType = 'audio/mpeg', onDone?: () => void): Promise<void> {
  const uri = await cacheClip(`preview-${Date.now()}`, audioBase64, mimeType);
  await playClip(uri);
  FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  onDone?.();
}

export async function stopPlayback(): Promise<void> {
  playOp += 1; // a request still preparing or retrying is cancelled too
  const p = currentPlayer;
  const settle = settleCurrent;
  if (!p) return;
  currentPlayer = null;
  settleCurrent = null;
  try { p.pause(); } catch {}
  if (settle) settle('stopped');
  else try { p.remove(); } catch {}
}

// ── Recording ─────────────────────────────────────────────────────────────
let currentRecording: AudioRecorder | null = null;
let meterTimer: ReturnType<typeof setInterval> | null = null;

export interface RecordingSample {
  /** Peak power in dBFS; -160 = silence. */
  db: number;
  durationMs: number;
}

// AAC in an .m4a container on both platforms: small, and what /api/transcribe
// already accepts from the web's Safari path.
const RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  isMeteringEnabled: true,
  extension: '.m4a',
};

const METER_INTERVAL_MS = 100;

/** Start a metered recording; `onSample` fires every 100 ms while recording. */
export async function startRecording(onSample: (s: RecordingSample) => void): Promise<void> {
  if (currentRecording) await stopRecording().catch(() => null);
  await setMode(true);
  const rec = new AudioModule.AudioRecorder(RECORDING_OPTIONS);
  await rec.prepareToRecordAsync();
  rec.record();
  currentRecording = rec;
  // expo-audio only pushes status on finish/error, so the level is polled.
  meterTimer = setInterval(() => {
    if (currentRecording !== rec) return;
    const st = rec.getStatus();
    if (st.isRecording) onSample({ db: st.metering ?? -160, durationMs: st.durationMillis });
  }, METER_INTERVAL_MS);
}

export interface RecordedAudio {
  uri: string;
  base64: string;
  mimeType: string;
  durationMs: number;
  bytes: number;
}

/** Stop the active recording and read it back, or null if nothing was recording. */
export async function stopRecording(): Promise<RecordedAudio | null> {
  const rec = currentRecording;
  if (!rec) return null;
  currentRecording = null;
  if (meterTimer) { clearInterval(meterTimer); meterTimer = null; }
  let durationMs = 0;
  try {
    durationMs = rec.getStatus().durationMillis;
    await rec.stop();
  } catch {
    return null;
  }
  const uri = rec.uri;
  if (!uri) return null;
  const [base64, info] = await Promise.all([
    FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 }),
    FileSystem.getInfoAsync(uri),
  ]);
  return {
    uri,
    base64,
    mimeType: 'audio/mp4',
    durationMs,
    bytes: info.exists ? info.size ?? 0 : 0,
  };
}

/** Upload a local file's raw bytes to a presigned PUT url. */
export async function putFile(uploadURL: string, uri: string, contentType: string): Promise<boolean> {
  const res = await FileSystem.uploadAsync(uploadURL, uri, {
    httpMethod: 'PUT',
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers: { 'Content-Type': contentType },
  });
  return res.status >= 200 && res.status < 300;
}
