// Structured diagnostics for the rehearsal / self-tape audio pipeline: one
// JSON line per event, timestamped and numbered so races can be read off a
// device log (`adb logcat | grep reherza`, or the Xcode console).
//
// Logs events, ids, states, counts and timings only — never transcript text,
// script text or audio.
let seq = 0;
// The latest events, kept in memory so a tester can read and share them from
// the phone (DiagSheet) without adb.
const RECENT_MAX = 400;
const recent: string[] = [];
const listeners = new Set<() => void>();
export const diagRecent = () => recent.slice();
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
    listeners.forEach((f) => f());
  } catch {}
}
