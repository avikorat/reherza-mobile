// Structured diagnostics for the rehearsal / self-tape audio pipeline: one
// JSON line per event, timestamped and numbered so races can be read off a
// device log (`adb logcat | grep reherza`, or the Xcode console).
//
// Logs events, ids, states, counts and timings only — never transcript text,
// script text or audio.
import * as FileSystem from 'expo-file-system/legacy';
import { decodeBase64, encodeBase64 } from './audioFormat';
import { zipStore } from './zip';

let seq = 0;
// The latest events, kept in memory so a tester can read and share them from
// the phone (DiagSheet) without adb.
const RECENT_MAX = 400;
const recent: string[] = [];
const listeners = new Set<() => void>();
// Also kept on disk (written at most every 2 s), so the events before a
// freeze or a crash can still be read and shared after the app is reopened.
const LOG = `${FileSystem.documentDirectory}diag.log`;
let previous: string[] = [];
const loaded = FileSystem.readAsStringAsync(LOG)
  .then((s) => { previous = s.split('\n').filter(Boolean).slice(-RECENT_MAX); }, () => {});
const all = () => (previous.length ? [...previous, '--- app restarted ---', ...recent] : recent.slice());
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const persist = () => {
  saveTimer ??= setTimeout(() => {
    saveTimer = null;
    void loaded.then(() => FileSystem.writeAsStringAsync(LOG, all().slice(-RECENT_MAX * 2).join('\n'))).catch(() => {});
  }, 2000);
};
export const diagRecent = () => all();

// The last recorded lines (copies of exactly what was saved and uploaded),
// so a tester can send the audio with the log: "Share with audio".
const AUDIO_DIR = `${FileSystem.documentDirectory}diag-audio/`;
const AUDIO_MAX = 12;
export function diagAudio(uri: string, name: string): void {
  void (async () => {
    await FileSystem.makeDirectoryAsync(AUDIO_DIR, { intermediates: true }).catch(() => {});
    await FileSystem.copyAsync({ from: uri, to: `${AUDIO_DIR}${Date.now()}-${name}` });
    const names = (await FileSystem.readDirectoryAsync(AUDIO_DIR)).sort(); // oldest first (timestamped)
    for (const n of names.slice(0, -AUDIO_MAX)) await FileSystem.deleteAsync(AUDIO_DIR + n, { idempotent: true });
  })().catch(() => {});
}

/** The log and the kept recordings as one .zip in the cache; returns its uri. */
export async function diagBundle(): Promise<string> {
  const files: { name: string; data: Uint8Array }[] = [{ name: 'diag.log', data: new TextEncoder().encode(all().join('\n')) }];
  for (const n of (await FileSystem.readDirectoryAsync(AUDIO_DIR).catch(() => [] as string[])).sort()) {
    const b64 = await FileSystem.readAsStringAsync(AUDIO_DIR + n, { encoding: FileSystem.EncodingType.Base64 }).catch(() => '');
    if (b64) files.push({ name: `audio/${n}`, data: decodeBase64(b64) });
  }
  const out = `${FileSystem.cacheDirectory}reherza-diagnostics.zip`;
  await FileSystem.writeAsStringAsync(out, encodeBase64(zipStore(files)), { encoding: FileSystem.EncodingType.Base64 });
  return out;
}
export const subscribeDiag = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

/** A short id for one run (a take, or a rehearsal pass), to group its events. */
export const newRunId = () => Math.random().toString(36).slice(2, 8);

export type DiagFields = Record<string, string | number | boolean | null | undefined>;

export function diag(event: string, fields: DiagFields = {}): void {
  try {
    const line = JSON.stringify({ t: Date.now(), n: ++seq, event, ...fields });
    // Only in development: a release build must not stream diagnostics to the
    // device log (adb logcat), where anyone with the phone could read them.
    // The in-memory ring buffer (DiagSheet) still works in every build.
    if (__DEV__) console.log(`[reherza] ${line}`);
    recent.push(line);
    if (recent.length > RECENT_MAX) recent.splice(0, recent.length - RECENT_MAX);
    persist();
    listeners.forEach((f) => f());
  } catch {}
}
