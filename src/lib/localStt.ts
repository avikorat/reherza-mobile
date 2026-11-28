import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as Network from 'expo-network';
import Stt, { type SttEngine, type SttText } from '../../modules/stt';
import { diag } from './diag';
import { lineGrammar, looksEnglish } from './rehearsal';
import { applyUtterance, emptyUtterances, lineText } from './transcript';
import type { SpeechSession } from './speech';

// On-device speech recognition we run ourselves, on Android and iOS
// (modules/stt, the same engines on both), fed the engine's own mic frames.
// See docs/Speech Recognition and Cue Timing.
//
// Engines, in order:
//  1. Vosk, English: each of your lines gets a recognizer limited to its words,
//     so the follower lands on script words as they are said.
//  2. Whisper tiny, 99 languages: scripts that aren't English, or when Vosk
//     can't run on this phone. Downloaded only when first needed (~103 MB).
//  3. The phone's recognizer (lib/speech), when neither is ready.
// Silero VAD runs alongside either engine and tells the scene when the actor
// is speaking, in place of the loudness gate.

// iOS: Library/Caches, which isn't backed up to iCloud (Apple's rule for
// content that can be downloaded again). If iOS clears it when storage runs
// low, the models download again on Wi-Fi and the phone's recognizer covers
// until then.
const ROOT = `${Platform.OS === 'ios' ? FileSystem.cacheDirectory : FileSystem.documentDirectory}stt/`;
const nativePath = (uri: string) => uri.replace(/^file:\/\//, '').replace(/\/$/, '');
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const localSttSupported = () => Stt !== null;

// ── Model files ──────────────────────────────────────────────────────────
// Each model lives in its own folder with a manifest written last, so a
// download cut off half way is never mistaken for a ready model. Two failed
// loads of a model mean it won't run on this phone: it is not downloaded again.
interface ModelSpec {
  name: string;
  /** Files to fetch, or a zip to unpack. */
  files?: Record<string, string>;
  zip?: { url: string; check: string };
}

const VOSK: ModelSpec = {
  name: 'vosk-small-en-0.15',
  zip: { url: 'https://alphacephei.com/vosk/models/vosk-model-small-en-us-0.15.zip', check: 'vosk-model-small-en-us-0.15/am/final.mdl' },
};
const VOSK_PATH = 'vosk-model-small-en-us-0.15';
const WHISPER_BASE = 'https://huggingface.co/csukuangfj/sherpa-onnx-whisper-tiny/resolve/main/';
const WHISPER: ModelSpec = {
  name: 'whisper-tiny-int8',
  files: {
    'encoder.onnx': `${WHISPER_BASE}tiny-encoder.int8.onnx`,
    'decoder.onnx': `${WHISPER_BASE}tiny-decoder.int8.onnx`,
    'tokens.txt': `${WHISPER_BASE}tiny-tokens.txt`,
  },
};
const VAD: ModelSpec = {
  name: 'silero-vad',
  files: { 'silero_vad.onnx': 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx' },
};

const dirOf = (m: ModelSpec) => `${ROOT}${m.name}/`;
const manifestOf = (m: ModelSpec) => `${dirOf(m)}ready.json`;
const failuresOf = (m: ModelSpec) => `${ROOT}${m.name}.load-failures`;
const MAX_LOAD_FAILURES = 2;
const loadFailures = async (m: ModelSpec) => Number(await FileSystem.readAsStringAsync(failuresOf(m)).catch(() => '0')) || 0;

async function modelReady(m: ModelSpec): Promise<boolean> {
  if (!localSttSupported() || (await loadFailures(m)) >= MAX_LOAD_FAILURES) return false;
  const check = m.zip ? m.zip.check : Object.keys(m.files ?? {})[0];
  const [man, file] = await Promise.all([FileSystem.getInfoAsync(manifestOf(m)), FileSystem.getInfoAsync(dirOf(m) + check)]);
  return man.exists && file.exists;
}

/** Only auto-download the big models on Wi-Fi / Ethernet, so a data plan is
 *  never spent without the actor choosing to. Unknown or offline counts as
 *  metered: the scene uses the phone's recognizer until a good connection. */
async function onUnmetered(): Promise<boolean> {
  try {
    const s = await Network.getNetworkStateAsync();
    return s.type === Network.NetworkStateType.WIFI || s.type === Network.NetworkStateType.ETHERNET;
  } catch { return false; }
}

async function download(url: string, to: string): Promise<number> {
  const res = await FileSystem.downloadAsync(url, to);
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
  const info = await FileSystem.getInfoAsync(to);
  const expected = Number(res.headers['Content-Length'] ?? res.headers['content-length'] ?? NaN);
  if (!info.exists || !info.size || (Number.isFinite(expected) && info.size !== expected)) throw new Error('incomplete download');
  return info.size;
}

const fetching = new Map<string, Promise<boolean>>();
/** Download a model if it isn't ready. Safe to call any time; never throws. */
function ensureModel(m: ModelSpec): Promise<boolean> {
  if (!localSttSupported()) return Promise.resolve(false);
  const running = fetching.get(m.name);
  if (running) return running;
  const p = (async () => {
    if ((await loadFailures(m)) >= MAX_LOAD_FAILURES) { diag('stt.model', { model: m.name, status: 'disabled-after-load-failures' }); return false; }
    if (await modelReady(m)) return true;
    if (!(await onUnmetered())) { diag('stt.model', { model: m.name, status: 'deferred-metered' }); return false; }
    const started = Date.now();
    const dir = dirOf(m);
    let bytes = 0;
    try {
      await FileSystem.deleteAsync(dir, { idempotent: true });
      await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
      if (m.zip) {
        const zip = `${FileSystem.cacheDirectory}${m.name}.zip`;
        try {
          bytes = await download(m.zip.url, zip);
          await Stt!.unzip(nativePath(zip), nativePath(dir));
        } finally {
          await FileSystem.deleteAsync(zip, { idempotent: true }).catch(() => {});
        }
        if (!(await FileSystem.getInfoAsync(dir + m.zip.check)).exists) throw new Error('unexpected archive layout');
      }
      for (const [file, url] of Object.entries(m.files ?? {})) {
        const part = `${dir}${file}.part`;
        bytes += await download(url, part);
        await FileSystem.moveAsync({ from: part, to: dir + file });
      }
      await FileSystem.writeAsStringAsync(manifestOf(m), JSON.stringify({ bytes }));
      diag('stt.model', { model: m.name, status: 'downloaded', ms: Date.now() - started, mb: Math.round(bytes / 1e6) });
      return true;
    } catch (e) {
      diag('stt.model', { model: m.name, status: 'failed', message: errMsg(e) });
      return false;
    } finally {
      fetching.delete(m.name);
    }
  })();
  fetching.set(m.name, p);
  return p;
}

/** From launch: Vosk and the VAD (~41 MB). Whisper waits until a scene needs it. */
export async function ensureLocalModels(): Promise<boolean> {
  if (!localSttSupported()) return false;
  // ponytail: models from earlier test builds (~51 MB Moonshine, the first Vosk folder); drop once no build with them is in use.
  void FileSystem.deleteAsync(`${FileSystem.documentDirectory}moonshine/`, { idempotent: true }).catch(() => {});
  void FileSystem.deleteAsync(`${FileSystem.documentDirectory}vosk/`, { idempotent: true }).catch(() => {});
  const [vosk] = await Promise.all([ensureModel(VOSK), ensureModel(VAD)]);
  return vosk;
}

// ── Loading ──────────────────────────────────────────────────────────────
const loaded = new Map<string, Promise<void>>();

function loadModel(m: ModelSpec, key: string, load: () => Promise<void>): Promise<void> {
  let p = loaded.get(key);
  if (p) return p;
  const started = Date.now();
  p = load().then(
    () => diag('stt.loaded', { model: m.name, ms: Date.now() - started }),
    async (e) => {
      loaded.delete(key);
      const failures = (await loadFailures(m)) + 1;
      await FileSystem.writeAsStringAsync(failuresOf(m), String(failures)).catch(() => {});
      diag('stt.load_failed', { model: m.name, failures, message: errMsg(e) });
      // Downloaded again next time — once; see MAX_LOAD_FAILURES.
      await FileSystem.deleteAsync(manifestOf(m), { idempotent: true }).catch(() => {});
      throw e;
    },
  );
  loaded.set(key, p);
  return p;
}

const loadVosk = () => loadModel(VOSK, 'vosk', () => Stt!.loadVosk(nativePath(dirOf(VOSK) + VOSK_PATH)));
const loadVad = () => loadModel(VAD, 'vad', () => Stt!.loadVad(nativePath(`${dirOf(VAD)}silero_vad.onnx`)));
// One Whisper is kept, set to one language: another language reloads it.
let whisperLanguage: string | null = null;
const loadWhisper = (language: string) => {
  if (whisperLanguage !== language) { loaded.delete('whisper'); whisperLanguage = language; }
  const d = dirOf(WHISPER);
  return loadModel(WHISPER, 'whisper', () => Stt!.loadWhisper(nativePath(`${d}encoder.onnx`), nativePath(`${d}decoder.onnx`), nativePath(`${d}tokens.txt`), language));
};
// A load must never stall scene-open: a healthy model loads in a second or
// two, so a load still unfinished after this long is treated as unready and
// the scene uses the phone's recognizer. The load keeps running (it stays
// cached), so the next scene gets the engine.
const LOAD_TIMEOUT_MS = 10000;
const ok = (p: Promise<void>): Promise<boolean> => {
  const settled = p.then(() => true, () => false); // always resolves; swallows a reject
  return Promise.race([settled, new Promise<boolean>((res) => setTimeout(() => res(false), LOAD_TIMEOUT_MS))]);
};

/** Free the models' memory when the scene screens close. */
export async function releaseLocalStt(): Promise<void> {
  if (!loaded.size) return;
  loaded.clear();
  whisperLanguage = null;
  try { await Stt?.release(); } catch {}
}

export interface LocalPlan { engine: SttEngine; language: string; vad: boolean }

/**
 * The engine for this scene, loaded and ready, or null for the phone's
 * recognizer. `lines` are the actor's lines (their language picks the engine).
 */
export async function pickLocalEngine(lines: string[]): Promise<LocalPlan | null> {
  if (!localSttSupported()) return null;
  const english = looksEnglish(lines);
  const vad = (await modelReady(VAD)) && (await ok(loadVad()));
  if (english && (await modelReady(VOSK)) && (await ok(loadVosk()))) return { engine: 'vosk', language: 'en', vad };
  // Whisper cuts speech by the VAD, so it needs it.
  const language = english ? 'en' : '';
  if (vad && (await modelReady(WHISPER)) && (await ok(loadWhisper(language)))) return { engine: 'whisper', language, vad };
  // Not ready yet: fetch it now for next time (and the VAD with it).
  void ensureModel(VAD).then(() => ensureModel(WHISPER));
  diag('stt.plan', { english, whisper: 'downloading' });
  return null;
}

// ── Session ──────────────────────────────────────────────────────────────
export interface LocalSpeechSession extends SpeechSession {
  /** Feed the engine's mic frames (16 kHz Float32, -1…1). */
  pushFrame(samples: Float32Array, sampleRate: number): void;
  /** Latest speech probability from the VAD (0…1), or null without one. */
  readonly vad: number | null;
}

let lineSeq = 0;

/**
 * One recognition session (a take, or a rehearsal run). Each of your lines
 * starts afresh; between lines no audio is processed. Both engines report a
 * segment in progress (partial) and close it after a pause (final) — the same
 * shape as the phone recognizers' results.
 */
export function startLocalSession(plan: LocalPlan, opts: { onFatal: () => void; tag?: Record<string, string | number> }): LocalSpeechSession {
  const tag = { ...(opts.tag ?? {}), engine: plan.engine };
  const s = Stt!;
  diag('stt.session', { ...tag, status: 'started', vad: plan.vad });

  let line: Parameters<SpeechSession['beginLine']>[0] | null = null;
  let lineId = 0;
  let u = emptyUtterances();
  let last = '';
  let stopped = false;
  let failed = false;
  let prob = -1;

  const fatal = (why: string, fields: Record<string, string | number> = {}) => {
    if (failed) return;
    failed = true;
    diag(why, { ...tag, ...fields });
    opts.onFatal();
  };

  const sub = s.addListener('onText', (e: SttText) => {
    if (stopped || !line || e.line !== lineId) return;
    if (e.error) { fatal('stt.error', { message: e.error }); return; }
    const next = applyUtterance(u, String(e.segment ?? 0), (e.text ?? '').replace(/\[unk\]/g, ' '), !!e.final);
    if (!next) return;
    u = next;
    const text = lineText(u.t, { seg: 0, skip: 0 });
    diag('stt.result', { ...tag, final: !!e.final, words: text.split(/\s+/).filter(Boolean).length, latencyMs: e.latencyMs });
    if (text !== last) { last = text; line.onTranscript(text); }
  });

  return {
    beginLine(h) {
      if (stopped) return;
      lineId = ++lineSeq;
      u = emptyUtterances();
      last = '';
      prob = -1;
      line = h;
      s.begin(lineId, plan.engine, plan.engine === 'vosk' && h.expected ? lineGrammar(h.expected) : null);
      h.onReady?.();
    },
    endLine() {
      if (!line) return;
      line = null;
      prob = -1;
      s.end();
    },
    get ready() { return !stopped; },
    get vad() { return prob >= 0 ? prob : null; },
    pushFrame(samples, sampleRate) {
      if (stopped || !line) return;
      // The models are 16 kHz only: hand over to the phone's recognizer.
      if (sampleRate !== 16000) { fatal('stt.bad_rate', { sampleRate }); return; }
      prob = s.feed(samples);
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      line = null;
      sub.remove();
      s.end();
      diag('stt.session', { ...tag, status: 'stopped' });
    },
  };
}
