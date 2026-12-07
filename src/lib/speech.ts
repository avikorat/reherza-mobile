import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ExpoSpeechRecognitionModule, type ExpoSpeechRecognitionOptions } from 'expo-speech-recognition';
import { volumeToDb } from './rehearsal';
import { diag } from './diag';
import { applyResult, baselineOf, commitInterim, emptyTranscript, lineText } from './transcript';

// Live speech recognition for word-by-word turn endpointing — the native
// stand-in for the web's SpeechRecognition.
//
// Supported where it can share the mic with a recording camera:
// - Android 13+: continuous mode makes the library capture the mic in our own
//   process (VOICE_RECOGNITION) and stream it to the recognizer, so Android's
//   concurrent-capture policy lets it run next to the camera. Older Android
//   hands the mic to another app's process, which a recording camera silences.
// - iOS: the recognizer taps the shared audio session and never deactivates
//   it. The session stays play-and-record with the options expo-audio uses, so
//   a running camera take or m4a recording keeps its audio; `iosMode` is
//   'videoRecording' next to the camera, 'default' next to expo-audio.

const isAndroid13 = Platform.OS === 'android' && Number(Platform.Version) >= 33;

export function speechSupported(): boolean {
  if (Platform.OS !== 'ios' && !isAndroid13) return false;
  try { return ExpoSpeechRecognitionModule.isRecognitionAvailable(); } catch { return false; }
}

// ── Engine choice, settled once per run ──
// On-device recognition answers faster, needs no network and has no
// one-minute cap, so it's preferred wherever its English model is present.
// On Android the phone's default service may be a vendor one (Samsung's)
// that doesn't support continuous mode; Google's is named explicitly instead.
const GOOGLE_ON_DEVICE = 'com.google.android.as';
// v2: offered once more, now that Self-Tape depends on it (and works offline with it).
const MODEL_OFFERED_KEY = 'reherza.speech.offlineModelOffered.v2';
const GOOGLE_SERVICES = ['com.google.android.tts', 'com.google.android.googlequicksearchbox'];
let engine: Pick<ExpoSpeechRecognitionOptions, 'requiresOnDeviceRecognition' | 'androidRecognitionServicePackage'> = {};

const hasEnglish = (locales: string[]) => locales.some((l) => /^en[-_]us$/i.test(l));

/** Google's on-device English model is installed (Android 13+), so recognition
 *  can run on the phone instead of over the network. */
async function offlineModelInstalled(): Promise<boolean> {
  if (!speechSupported() || Platform.OS !== 'android') return false;
  if (!ExpoSpeechRecognitionModule.getSpeechRecognitionServices().includes(GOOGLE_ON_DEVICE)) return false;
  const { installedLocales } = await ExpoSpeechRecognitionModule.getSupportedLocales({ androidRecognitionServicePackage: GOOGLE_ON_DEVICE });
  return hasEnglish(installedLocales);
}

/**
 * Get Google's on-device English model onto the phone, from app launch, so
 * the word follower runs on the device before the first scene. Without it the
 * phone falls back to Google's network recognizer, which is where the
 * follower lagged.
 * - Android 14+: a silent background download (Google's service may wait for
 *   Wi-Fi). Asked again on each launch until the model is there — a no-op once
 *   it is, or while a download is already queued.
 * - Android 13: the platform only offers a one-tap system dialog. Shown once,
 *   ever; if declined, the user can still add it in Settings.
 * - Older Android, phones without Google's on-device service, iOS: nothing to do.
 * Never throws; safe to call on every launch.
 */
export async function ensureOfflineSpeechModel(): Promise<void> {
  try {
    if (Platform.OS !== 'android' || !isAndroid13) return;
    if (!ExpoSpeechRecognitionModule.getSpeechRecognitionServices().includes(GOOGLE_ON_DEVICE)) {
      diag('stt.model', { status: 'no-on-device-service' });
      return;
    }
    if (await offlineModelInstalled()) { diag('stt.model', { status: 'installed' }); return; }
    if (Number(Platform.Version) >= 34) {
      const r = await ExpoSpeechRecognitionModule.androidTriggerOfflineModelDownload({ locale: 'en-US' });
      diag('stt.model', { status: r.status });
      return;
    }
    if (await AsyncStorage.getItem(MODEL_OFFERED_KEY).catch(() => '1')) return;
    await AsyncStorage.setItem(MODEL_OFFERED_KEY, '1').catch(() => {});
    const r = await ExpoSpeechRecognitionModule.androidTriggerOfflineModelDownload({ locale: 'en-US' });
    diag('stt.model', { status: r.status });
  } catch (e) {
    diag('stt.model', { status: 'failed', message: e instanceof Error ? e.message : String(e) });
  }
}

async function chooseEngine(): Promise<void> {
  engine = {};
  try {
    if (Platform.OS === 'ios') {
      if (ExpoSpeechRecognitionModule.supportsOnDeviceRecognition()) engine = { requiresOnDeviceRecognition: true };
      return;
    }
    // The model is fetched from app launch (ensureOfflineSpeechModel); here it
    // is only used if it's there — no prompt before a scene.
    if (await offlineModelInstalled()) { engine = { requiresOnDeviceRecognition: true }; return; }
    const services = ExpoSpeechRecognitionModule.getSpeechRecognitionServices();
    const google = GOOGLE_SERVICES.find((p) => services.includes(p));
    const current = ExpoSpeechRecognitionModule.getDefaultRecognitionService().packageName;
    if (google && !GOOGLE_SERVICES.includes(current)) engine = { androidRecognitionServicePackage: google };
  } catch {
    engine = {};
  }
  diag('stt.engine', { platform: Platform.OS, version: String(Platform.Version), onDevice: !!engine.requiresOnDeviceRecognition, service: engine.androidRecognitionServicePackage ?? 'default' });
}

/** Asks for speech recognition access (iOS shows its own prompt; Android only
 *  needs the mic) and picks the engine. True when recognition can run. */
export async function ensureSpeechPermission(): Promise<boolean> {
  if (!speechSupported()) return false;
  try {
    const current = await ExpoSpeechRecognitionModule.getPermissionsAsync();
    const granted = current.granted || (current.canAskAgain && (await ExpoSpeechRecognitionModule.requestPermissionsAsync()).granted);
    if (granted) await chooseEngine();
    return granted;
  } catch {
    return false;
  }
}

/** Speech access as it stands, without asking: for a screen coming back from
 *  Settings. Granted, it settles the engine as ensureSpeechPermission does. */
export async function speechAllowedNow(): Promise<boolean> {
  if (!speechSupported()) return false;
  try {
    return (await ExpoSpeechRecognitionModule.getPermissionsAsync()).granted && (await ensureSpeechPermission());
  } catch {
    return false;
  }
}

// Endings worth retrying: on Android every error (a quiet stretch included)
// tears the session down, but the actor may only be taking a beat.
const FATAL = new Set(['not-allowed', 'service-not-allowed', 'language-not-supported', 'audio-capture', 'network']);
const MAX_RESTARTS = 4;

let session = 0;

export interface LineHandlers {
  /** The whole transcript so far, each time it changes. `final`: the
   *  recognizer closed a segment, i.e. it has already heard a pause. */
  onTranscript: (text: string, final?: boolean) => void;
  /** Once, if recognition can't run for this line. */
  onFail: () => void;
  /** The input level in dB, ~every 100 ms, when asked for. */
  onVolume?: (db: number) => void;
  /** Once, when the recognizer is actually listening. */
  onReady?: () => void;
}

/** A running line listener. `stop()` resolves once the recognizer has fully
 *  ended, so the next user of the mic or the speaker can start safely. */
export type StopListening = () => Promise<void>;

// The previous session's teardown. A new session starts only after it: on
// Android a recognizer started while the last one is still closing fails as
// "busy", and the retry loses the actor's first words.
let teardown: Promise<void> = Promise.resolve();
const TEARDOWN_CAP_MS = 1200;

/** Listen for one line. Returns a stop function (safe to call more than once). */
export function listenForLine(line: string, h: LineHandlers, iosMode: 'default' | 'videoRecording' = 'default', tag: Record<string, string | number> = {}): StopListening {
  const { onTranscript, onFail, onVolume, onReady } = h;
  const id = ++session;
  const live = () => id === session;
  // Continuous recognition is segmented on Android and on iOS 18+ (the library
  // marks each pause final, and what follows arrives as a new segment); a
  // final result closes a segment and the next starts empty. A restart also
  // starts empty, so whatever was heard is committed first.
  let committed = '';
  let interim = '';
  let last = '';
  let restarts = 0;
  let fatal = false;
  // A previous session's abort can still deliver its 'end' after this one is
  // created, so 'end' only counts after this session's own 'start'.
  let started = false;
  // A recognizer is running (begun, and its 'end' not yet seen).
  let running = false;
  let readyOnce = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const emit = () => {
    const t = `${committed} ${interim}`.trim();
    if (t !== last) { last = t; onTranscript(t); }
  };
  const subs = [
    ExpoSpeechRecognitionModule.addListener('start', () => {
      if (!live()) return;
      started = true;
      diag('stt.ready', { ...tag, restarts });
      if (!readyOnce) { readyOnce = true; onReady?.(); }
    }),
    ExpoSpeechRecognitionModule.addListener('result', (e) => {
      if (!live()) return;
      const t = e.results[0]?.transcript?.trim() ?? '';
      if (e.isFinal) {
        committed = `${committed} ${t}`.trim();
        interim = '';
      } else {
        interim = t;
      }
      diag('stt.result', { ...tag, final: !!e.isFinal, words: `${committed} ${interim}`.trim().split(/\s+/).filter(Boolean).length });
      emit();
    }),
    ExpoSpeechRecognitionModule.addListener('volumechange', (e) => { if (live() && onVolume) onVolume(volumeToDb(e.value)); }),
    ExpoSpeechRecognitionModule.addListener('error', (e) => {
      if (!live() || e.error === 'aborted') return;
      diag('stt.error', { ...tag, error: e.error, fatal: FATAL.has(e.error), started });
      if (FATAL.has(e.error)) fatal = true;
      // An error before 'start' means this attempt never ran; its 'end' won't count.
      if (!started) ended();
    }),
    ExpoSpeechRecognitionModule.addListener('end', () => { if (live() && started) ended(); }),
  ];
  const ended = () => {
    started = false;
    running = false;
    committed = `${committed} ${interim}`.trim();
    interim = '';
    if (fatal && engine.requiresOnDeviceRecognition) {
      // The on-device model can't serve this (missing or busy): drop to the
      // regular service for the rest of the run rather than failing each line.
      engine = {};
      fatal = false;
    } else if (fatal || restarts >= MAX_RESTARTS) {
      fail();
      return;
    }
    restarts += 1;
    diag('stt.restart', { ...tag, restarts });
    retry = setTimeout(() => { if (live()) begin(); }, 150);
  };
  const stop: StopListening = () => {
    clearTimeout(retry);
    subs.forEach((s) => s.remove());
    if (!live()) return teardown;
    session += 1;
    diag('stt.stop', { ...tag, running });
    if (!running) return teardown;
    running = false;
    // Wait for this recognizer's 'end' (always its last event) before the
    // next session or the partner's audio may use the mic or speaker.
    teardown = new Promise<void>((resolve) => {
      let sub: { remove: () => void } | null = null;
      const finish = () => { clearTimeout(cap); sub?.remove(); resolve(); };
      const cap = setTimeout(() => { diag('stt.teardown_timeout', tag); finish(); }, TEARDOWN_CAP_MS);
      sub = ExpoSpeechRecognitionModule.addListener('end', finish);
      try { ExpoSpeechRecognitionModule.abort(); } catch { finish(); }
    });
    return teardown;
  };
  const fail = () => { diag('stt.failed', tag); void stop(); onFail(); };
  const begin = () => {
    running = true;
    diag('stt.start', { ...tag, restarts });
    try {
      ExpoSpeechRecognitionModule.start({
        lang: 'en-US',
        interimResults: true,
        continuous: true,
        maxAlternatives: 1,
        ...engine,
        // Bias toward the script's own words (names, invented terms).
        contextualStrings: [...new Set(line.split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}'’-]/gu, '')).filter((w) => w.length > 2))].slice(0, 100),
        iosCategory: { category: 'playAndRecord', categoryOptions: ['defaultToSpeaker', 'allowBluetooth', 'allowBluetoothA2DP', 'duckOthers'], mode: iosMode },
        androidIntentOptions: { EXTRA_MASK_OFFENSIVE_WORDS: false },
        volumeChangeEventOptions: { enabled: !!onVolume, intervalMillis: 100 },
      });
    } catch {
      fail();
    }
  };
  // Start only once the previous session has fully closed.
  void teardown.then(() => { if (live()) begin(); });
  return stop;
}

// ── One session for a whole take (the web's self-tape) ──────────────────────
// Starting a recognizer per line costs its warm-up (service bind, model start)
// at the top of every line, so the follower trails the actor by about a
// second; stopping it per line made the partner wait for the teardown. The
// Studio's mic is recording for the whole take anyway, so — as the web does —
// one session runs through it and each line reads only what was heard after
// it began (lib/transcript).

export interface SpeechSession {
  /** Start following a line: transcripts from here on, and the input level. */
  beginLine(h: Pick<LineHandlers, 'onTranscript' | 'onVolume' | 'onReady'> & {
    /** The line's words, for a recognizer that is limited to them (Vosk). */
    expected?: string;
  }): void;
  /** Stop following; the session keeps running, so nothing waits on this. */
  endLine(): void;
  /** True once the recognizer is listening (and not in a restart). */
  readonly ready: boolean;
  stop(): Promise<void>;
}

const SESSION_MAX_RESTARTS_PER_MIN = 20;

export function startSpeechSession(opts: {
  /** Words to bias toward: the actor's lines. */
  vocabulary: string[];
  iosMode: 'default' | 'videoRecording';
  /** Recognition can't run any more (permission, service, language). */
  onFatal: () => void;
  tag?: Record<string, string | number>;
}): SpeechSession {
  const tag = opts.tag ?? {};
  const id = ++session;
  const live = () => id === session;
  let t = emptyTranscript();
  let base = baselineOf(t);
  let line: Pick<LineHandlers, 'onTranscript' | 'onVolume' | 'onReady'> | null = null;
  let last = '';
  let ready = false;
  let running = false;
  let fatal = false;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const restarts: number[] = [];
  const emit = (final = false) => {
    if (!line) return;
    const text = lineText(t, base);
    // A final is passed on even when its text matches the last partial.
    if (text !== last || (final && text)) { last = text; line.onTranscript(text, final); }
  };
  const subs = [
    ExpoSpeechRecognitionModule.addListener('start', () => {
      if (!live()) return;
      ready = true;
      diag('stt.ready', { ...tag, session: 'take' });
      line?.onReady?.();
    }),
    ExpoSpeechRecognitionModule.addListener('result', (e) => {
      if (!live()) return;
      t = applyResult(t, e.results[0]?.transcript ?? '', !!e.isFinal);
      if (line) diag('stt.result', { ...tag, final: !!e.isFinal, words: lineText(t, base).split(/\s+/).filter(Boolean).length });
      emit(!!e.isFinal);
    }),
    ExpoSpeechRecognitionModule.addListener('volumechange', (e) => { if (live() && line?.onVolume) line.onVolume(volumeToDb(e.value)); }),
    ExpoSpeechRecognitionModule.addListener('error', (e) => {
      if (!live() || e.error === 'aborted') return;
      diag('stt.error', { ...tag, error: e.error, fatal: FATAL.has(e.error), session: 'take' });
      if (FATAL.has(e.error)) fatal = true;
      if (!running) ended();
    }),
    ExpoSpeechRecognitionModule.addListener('end', () => { if (live() && running) ended(); }),
  ];
  const ended = () => {
    running = false;
    ready = false;
    t = commitInterim(t);
    if (stopped) return;
    if (fatal && engine.requiresOnDeviceRecognition) { engine = {}; fatal = false; }
    const now = Date.now();
    while (restarts.length && now - restarts[0] > 60000) restarts.shift();
    if (fatal || restarts.length >= SESSION_MAX_RESTARTS_PER_MIN) {
      diag('stt.failed', { ...tag, session: 'take' });
      void stop();
      opts.onFatal();
      return;
    }
    restarts.push(now);
    diag('stt.restart', { ...tag, session: 'take', restarts: restarts.length });
    retry = setTimeout(() => { if (live() && !stopped) begin(); }, 150);
  };
  const begin = () => {
    running = true;
    diag('stt.start', { ...tag, session: 'take' });
    try {
      ExpoSpeechRecognitionModule.start({
        lang: 'en-US',
        interimResults: true,
        continuous: true,
        maxAlternatives: 1,
        ...engine,
        contextualStrings: [...new Set(opts.vocabulary.flatMap((l) => l.split(/\s+/)).map((w) => w.replace(/[^\p{L}\p{N}'’-]/gu, '')).filter((w) => w.length > 2))].slice(0, 100),
        iosCategory: { category: 'playAndRecord', categoryOptions: ['defaultToSpeaker', 'allowBluetooth', 'allowBluetoothA2DP', 'duckOthers'], mode: opts.iosMode },
        androidIntentOptions: { EXTRA_MASK_OFFENSIVE_WORDS: false },
        volumeChangeEventOptions: { enabled: true, intervalMillis: 100 },
      });
    } catch {
      fatal = true;
      ended();
    }
  };
  const stop = (): Promise<void> => {
    if (stopped) return teardown;
    stopped = true;
    clearTimeout(retry);
    subs.forEach((s) => s.remove());
    line = null;
    if (!live()) return teardown;
    session += 1;
    diag('stt.stop', { ...tag, session: 'take', running });
    if (!running) return teardown;
    running = false;
    teardown = new Promise<void>((resolve) => {
      let sub: { remove: () => void } | null = null;
      const finish = () => { clearTimeout(cap); sub?.remove(); resolve(); };
      const cap = setTimeout(finish, TEARDOWN_CAP_MS);
      sub = ExpoSpeechRecognitionModule.addListener('end', finish);
      try { ExpoSpeechRecognitionModule.abort(); } catch { finish(); }
    });
    return teardown;
  };
  void teardown.then(() => { if (live() && !stopped) begin(); });
  return {
    beginLine(h) {
      base = baselineOf(t);
      last = '';
      line = h;
      if (ready) h.onReady?.();
    },
    endLine() { line = null; },
    get ready() { return ready; },
    stop,
  };
}
