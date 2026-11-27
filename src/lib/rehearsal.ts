// Pure helpers for the rehearsal room — a port of the web's RehearsalRoom
// turn logic, lib/endpointing.ts, lib/prep-lines.ts and lib/analysis.ts
// (wordDiff). No React Native imports, so `node dev/check-rehearsal.ts` can
// exercise it.
import type { DeliveryScores, ParsedLine, PlayableLine } from '../types';
import type { PrepLine } from '../api';

// ── Sequence ──────────────────────────────────────────────────────────────

/** The steps to perform, as indices into `lines`. Focus mode keeps each weak
 *  user line plus the AI line right before it (the cue). */
export function buildSequence(lines: PlayableLine[], focus?: number[]): number[] {
  const all = lines.map((_, i) => i);
  if (!focus?.length) return all;
  const want = new Set(focus);
  const keep = new Set<number>();
  lines.forEach((l, i) => {
    if (!l.mine || !want.has(l.lineIndex)) return;
    keep.add(i);
    if (i > 0 && !lines[i - 1].mine) keep.add(i - 1);
  });
  return keep.size ? [...keep].sort((a, b) => a - b) : all;
}

/** Redo walks back to the most recent user step (or stays put). */
export function findRedoStep(seq: number[], lines: PlayableLine[], step: number): number {
  for (let s = step; s >= 0; s--) if (lines[seq[s]]?.mine) return s;
  return step;
}

// ── Timing ────────────────────────────────────────────────────────────────

export const wordCount = (text: string): number => text.trim().split(/\s+/).filter(Boolean).length;

/** How long a line should take to say — the endpointing yardstick. */
export const expectedMs = (text: string): number => Math.max(800, wordCount(text) * 360);

/** Silent-read length for a mock / unvoiced AI line. */
export const estimateDuration = (text: string): number => Math.max(1200, text.length * 60);

// ── Endpointing: a port of the web's lib/endpointing.ts ──────────────────
// Silence is always measured from the audio level. Speech recognition only
// changes how much trailing silence ends the turn: a line heard through ends
// fast, a half-said line gets patience, a barely-started one up to 10 s.
const LINE_COMPLETE_MS = 500;
const MOSTLY_SPOKEN_RATIO = 0.75;
const MOSTLY_SPOKEN_FLOOR_MS = 500;
const MIN_SPOKEN_RATIO = 0.4;
const MIN_SPOKEN_FLOOR_MS = 400;
const MIN_COVERAGE = 0.3;
const GIVE_UP_SILENCE_MS = 10000;
/** The web's patience on phones: Rehearsal 1000 ms, Self-Tape 2000 ms. */
export const PATIENT_MS = 1000;
export const STUDIO_PATIENT_MS = 2000;
/** Share of the line's words heard that counts as "said through". */
export const LINE_COMPLETE_COVERAGE = 0.8;
export const LONG_PAUSE_MS = 1500;

// Additions on top of the web's rules (docs/Speech Recognition and Cue Timing):
// - Short lines ("No.", "Get out"): recognizers often miss one or two words,
//   so a clear burst of speech followed by a short quiet ends the turn.
// - Weak completion: most of the line heard, then a long quiet — the actor
//   dropped or swallowed the end — moves on instead of waiting out patience.
// - A beat or pause marked on the line gives the actor's own pause more room.
const SHORT_LINE_QUIET_MS = [0, 500, 800];
const SHORT_LINE_MIN_SPEECH_MS = 250;
const WEAK_COMPLETION_COVERAGE = 0.75;
const WEAK_COMPLETION_MS = 1500;
const BEAT_EXTRA_MS = 1500;

// The cue a scene partner gives: the line's ending was heard, in order (see
// endingEvidence) — then only a short quiet is needed before they come in.
// Human turn-taking gaps are ~200 ms; waiting for 80% of the words to show
// up anywhere and then 500-1000 ms more is what made the partner feel late.
const ENDING_QUIET_MS = 250;

export interface LineSignal {
  /** The line's ending was heard, in order (endingEvidence().supported). */
  endSupported?: boolean;
  /** Recognition is running and has produced results for this line. */
  contentSignal?: boolean;
  /** Coverage has reached LINE_COMPLETE_COVERAGE at some point this line. */
  lineComplete?: boolean;
  coverage?: number;
  /** The line's word count, when it is one or two words. */
  shortLine?: number;
  /** A beat or pause is marked on the line. */
  beat?: boolean;
}

/** How much trailing silence ends the turn (the web's silenceWindow, plus the additions above). */
export function silenceWindowMs(speechMs: number, expected: number, patientMs = PATIENT_MS, sig: LineSignal = {}): number {
  if (sig.endSupported) return ENDING_QUIET_MS;
  if (sig.lineComplete) return LINE_COMPLETE_MS;
  const coverage = sig.coverage ?? 0;
  if (sig.shortLine && coverage === 0 && speechMs >= SHORT_LINE_MIN_SPEECH_MS) return SHORT_LINE_QUIET_MS[sig.shortLine];
  if (expected > 0) {
    const covered = coverage >= MIN_COVERAGE;
    const spoke = speechMs >= Math.max(MIN_SPOKEN_FLOOR_MS, expected * MIN_SPOKEN_RATIO);
    if (!covered && !spoke) return GIVE_UP_SILENCE_MS;
  }
  if (!sig.contentSignal && expected > 0 && speechMs >= expected * MOSTLY_SPOKEN_RATIO && speechMs >= MOSTLY_SPOKEN_FLOOR_MS) return LINE_COMPLETE_MS;
  if (sig.beat) return patientMs + BEAT_EXTRA_MS;
  return coverage >= WEAK_COMPLETION_COVERAGE ? Math.min(patientMs, WEAK_COMPLETION_MS) : patientMs;
}

// ── Ending evidence (docs/Speech Recognition and Cue Timing) ───────────────
// The line aligned IN ORDER to what was heard: longest common subsequence,
// with longer words allowed to be slightly misheard. Tells exactly whether
// the actor reached the end of the line, instead of guessing from how many
// of its words turned up anywhere.

// Sounds rather than words ("Hmm.", "Uh…", "Oh!"): scripts and recognizers
// each spell them their own way, so they match by family.
const INTERJECTIONS: Array<[RegExp, string]> = [
  [/^(?=[hm]*m)[hm]+$/, 'hmm'],              // hmm, hm, mm, mmm, mhm, mmhmm
  [/^(u+h+m*|u+m+|e+r+m*|e+h+)$/, 'uh'],     // uh, um, uhm, er, erm, eh
  [/^a+h+$/, 'ah'],
  [/^o+h+$/, 'oh'],
  [/^h+u+h+$/, 'huh'],
];
/** The family a sound belongs to ("hm" → "hmm"), or null for a real word. */
export function interjection(w: string): string | null {
  for (const [re, family] of INTERJECTIONS) if (re.test(w)) return family;
  return null;
}
/** Spellings a recognizer might know a sound by (its grammar gets them all). */
const INTERJECTION_SPELLINGS: Record<string, string[]> = {
  hmm: ['hmm', 'hm', 'mm', 'mmm', 'mhm'], uh: ['uh', 'um', 'er', 'erm'], ah: ['ah'], oh: ['oh'], huh: ['huh'],
};

/** Two words match: equal, the same sound, or both longer than 3 letters and ≥70% alike. */
export function wordsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  const ia = interjection(a);
  if (ia) return ia === interjection(b);
  const la = a.length, lb = b.length;
  if (Math.min(la, lb) <= 3 || Math.abs(la - lb) > 0.3 * Math.max(la, lb)) return false;
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  for (let i = 1; i <= la; i++) {
    const cur = [i];
    for (let j = 1; j <= lb; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return 1 - prev[lb] / Math.max(la, lb) >= 0.7;
}

export interface EndingEvidence {
  /** Line words matched, in order. */
  matched: number;
  coverage: number;
  /** The line's last word was heard as the latest matched word. */
  lastMatched: boolean;
  /** Matched words in a row at the end of the line. */
  endingRun: number;
  /** One or two words: all heard. Longer: last word + the one before it + ≥75% of the line. */
  supported: boolean;
}

export function endingEvidence(expected: string[], heard: string[]): EndingEvidence {
  const n = expected.length, m = heard.length;
  if (!n || !m) return { matched: 0, coverage: 0, lastMatched: false, endingRun: 0, supported: false };
  const eq = expected.map((e) => heard.map((h) => wordsMatch(e, h)));
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1], eq[i - 1][j - 1] ? dp[i - 1][j - 1] + 1 : 0);
  // Walk back from the end, pairing the line's last word with the latest
  // word heard when they match (a tight ending).
  const hit = new Array<boolean>(n).fill(false);
  for (let i = n, j = m; i > 0 && j > 0; ) {
    if (eq[i - 1][j - 1] && dp[i][j] === dp[i - 1][j - 1] + 1) { hit[i - 1] = true; i--; j--; }
    else if (dp[i - 1][j] >= dp[i][j - 1]) i--;
    else j--;
  }
  const matched = dp[n][m];
  let endingRun = 0;
  for (let i = n - 1; i >= 0 && hit[i]; i--) endingRun++;
  const coverage = matched / n;
  const lastMatched = hit[n - 1];
  // A long line can lose a few words to the recognizer (12 of 17 heard on
  // device) while the actor plainly finished it: with its last two words
  // heard in order, 60% is enough there.
  const minCoverage = n >= 8 ? 0.6 : WEAK_COMPLETION_COVERAGE;
  const supported = n <= 2 ? matched === n : lastMatched && endingRun >= 2 && coverage >= minCoverage;
  return { matched, coverage, lastMatched, endingRun, supported };
}

/** The web's tokenizer, plus curly apostrophes folded so "I’d" meets "I'd". */
export const tokens = (s: string): string[] =>
  s.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9\s']/gi, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);

/** Share of the line's words present anywhere in the transcript (order-free, as on the web). */
export function lineCoverage(transcript: string, expectedWords: string[]): number {
  if (!expectedWords.length) return 0;
  const heard = new Set(tokens(transcript));
  return expectedWords.filter((w) => heard.has(w)).length / expectedWords.length;
}

// ── Level gate: is the actor making sound right now? ──
// The web decides this with a VAD over true RMS. Native gets one level per
// ~100 ms whose scale differs by phone and source (Android's recorder meter
// is a peak, the recognizer's volume is its own scale), so a fixed dB
// threshold misfires: noise reads as speech and the turn never ends. The gate
// is relative to the room instead: the noise floor is a low percentile of the
// last few seconds (robust to one-off dips, which a plain minimum is not, and
// speech always has gaps within that window), speech is a clear rise above
// it, with on/off hysteresis like the web VAD's 0.5 / 0.35.
// ponytail: fixed margins; tune GATE_ON/OFF_DB per device class if needed.
const GATE_ON_DB = 14;
const GATE_OFF_DB = 9;
const FLOOR_WINDOW_MS = 4000;
const FLOOR_PERCENTILE = 0.1;
const FLOOR_CAP_DB = -40;   // until the room has been heard, assume a quiet one
const FLOOR_WARMUP_MS = 1000;
const NO_SIGNAL_DB = -100;  // -160 = no data (first poll, silenced capture)
// The web VAD's thresholds: speech starts at 0.5 and holds down to 0.35.
const VAD_ON = 0.5;
const VAD_OFF = 0.35;
// Once the line's ending has been heard, the actor has finished when no new
// word has arrived for this long and the VAD isn't confidently hearing
// speech. Waiting for the VAD's low-confidence tail (0.35-0.5) to clear as
// well added 0.5-0.9 s before the partner on device.
const STABLE_END_MS = 400;
/** …and at least this much unbroken quiet: room noise that keeps flicking
 *  the VAD can't hold the turn open, but a gap between syllables can't end it. */
const STABLE_QUIET_MS = 150;

export interface LevelGate { history: Array<{ t: number; db: number }>; floor: number; speaking: boolean }
export const newLevelGate = (): LevelGate => ({ history: [], floor: FLOOR_CAP_DB, speaking: false });

export function feedLevel(g: LevelGate, db: number, now: number): LevelGate {
  if (db <= NO_SIGNAL_DB) return { ...g, speaking: false };
  const history = [...g.history.filter((h) => now - h.t <= FLOOR_WINDOW_MS), { t: now, db }];
  const sorted = history.map((h) => h.db).sort((a, b) => a - b);
  const quietest = sorted[Math.floor((sorted.length - 1) * FLOOR_PERCENTILE)];
  const warm = now - history[0].t >= FLOOR_WARMUP_MS;
  const floor = warm ? quietest : Math.min(FLOOR_CAP_DB, quietest);
  const speaking = db - floor >= (g.speaking ? GATE_OFF_DB : GATE_ON_DB);
  return { history, floor, speaking };
}

/** The recognizer's volume event (-2…10, linear over -60…0 dB) back to dB. */
export const volumeToDb = (v: number): number => ((v + 2) / 12) * 60 - 60;

export interface Endpointer {
  speechMs: number;
  silenceMs: number;
  longPauses: number;
  firstSpeechAt: number | null;
  lastSpeechAt: number | null;
  /** The silence window last applied, for debugging. */
  windowMs: number;
  /** True once, when trailing silence crosses the window after speech. */
  done: boolean;
}

export const newEndpointer = (): Endpointer => ({
  speechMs: 0, silenceMs: 0, longPauses: 0, firstSpeechAt: null, lastSpeechAt: null, windowMs: 0, done: false,
});

/** Feed one frame. `dt` = ms since the previous frame. */
export function feedEndpointer(
  e: Endpointer, speaking: boolean, dt: number, now: number, expected: number,
  patientMs = PATIENT_MS, sig: LineSignal = {}
): Endpointer {
  if (e.done) return e;
  const n = { ...e };
  if (speaking) {
    n.speechMs += Math.min(dt, 250);
    n.firstSpeechAt ??= now;
    n.lastSpeechAt = now;
    n.silenceMs = 0;
  } else if (n.firstSpeechAt != null) {
    const before = n.silenceMs;
    n.silenceMs += dt;
    if (before < LONG_PAUSE_MS && n.silenceMs >= LONG_PAUSE_MS) n.longPauses += 1;
    n.windowMs = silenceWindowMs(n.speechMs, expected, patientMs, sig);
    if (n.silenceMs >= n.windowMs) n.done = true;
  }
  return n;
}

/**
 * One user turn: level frames and recognition results in, "done" out. Both
 * screens drive this; only where their level and transcript come from differs.
 */
export interface LineOptions {
  /** A [CUE] after this many of the line's words (PlayableLine.cueAfter). */
  cueAfter?: number;
  /** A beat or pause is marked on the line (hasBeat). */
  beat?: boolean;
}

export class LineTurn {
  ep = newEndpointer();
  coverage = 0;
  lineComplete = false;
  contentSignal = false;
  /** Any sound or any recognized word this turn. */
  heard = false;
  /** Any real level frame at all; a silenced capture only ever reports -160. */
  hadSignal = false;
  /** The line's ending has been heard, in order (sticky: a recognizer
   *  revision can't take it back). */
  endSupported = false;
  /** Line words matched in order, by the latest transcript. */
  matched = 0;
  /** Which rule ended the turn (diagnostics). */
  endedBy: 'silence' | 'stable' | 'cue' | null = null;
  private words: string[];
  /** One or two words, or only sounds ("Hmm.", "Uh, um…"): any clear sound
   *  counts as the actor speaking, and the short-line rules apply. */
  private sound: boolean;
  private lastWordsAt = 0;
  private lastVad: number | null = null;
  private lastMatched = false;
  private endingRun = 0;
  /** Every word recognized this turn: a recognizer revision or a segment
   *  reset can't un-hear one. */
  private heardWords = new Set<string>();
  private expected: number;
  private patientMs: number;
  private gate: { current: LevelGate };
  private last = 0;
  private cue: boolean;
  private beat: boolean;
  constructor(text: string, expected: number, patientMs: number, gate: { current: LevelGate }, opts: LineOptions = {}) {
    // With a [CUE], only the words before it are what the actor must reach.
    this.cue = !!opts.cueAfter;
    this.words = tokens(this.cue ? text.split(/\s+/).slice(0, opts.cueAfter).join(' ') : text);
    this.sound = this.words.length <= 2 || this.words.every((w) => interjection(w) !== null);
    this.beat = !!opts.beat;
    this.expected = expected;
    this.patientMs = patientMs;
    this.gate = gate;
  }
  /** A level frame in dB, and the VAD's speech probability when there is
   *  one (Silero, Android): then the VAD decides "speaking", with the web
   *  VAD's 0.5 / 0.35 hysteresis, instead of the loudness gate. Returns true
   *  once, when the turn has ended. */
  level(db: number, now: number, vad?: number | null): boolean {
    const was = this.ep.done;
    const dt = this.last ? Math.min(now - this.last, 400) : 100;
    this.last = now;
    this.lastVad = vad ?? null;
    if (db > NO_SIGNAL_DB) this.hadSignal = true;
    const prev = this.gate.current.speaking;
    this.gate.current = feedLevel(this.gate.current, db, now);
    if (vad != null) {
      // Once the ending is heard, only confident speech holds the turn open.
      const vadSpeech = vad >= (prev && !this.endSupported ? VAD_OFF : VAD_ON);
      // The VAD often doesn't take a hum ("Hmm.") for speech; on a short or
      // sound-only line a clear rise in loudness counts too.
      this.gate.current = { ...this.gate.current, speaking: vadSpeech || (this.sound && this.gate.current.speaking) };
    }
    if (this.gate.current.speaking) this.heard = true;
    this.ep = feedEndpointer(this.ep, this.gate.current.speaking, dt, now, this.expected, this.patientMs, {
      endSupported: this.endSupported,
      contentSignal: this.contentSignal, lineComplete: this.lineComplete, coverage: this.coverage > 0 ? this.coverage : undefined,
      shortLine: this.sound ? Math.min(this.words.length, 2) : undefined, beat: this.beat,
    });
    if (this.ep.done) this.endedBy ??= 'silence';
    // The ending was heard, no new word has come since, and the actor has
    // been quiet a moment: they're done (an ad-lib or a drawn-out last word
    // keeps the quiet from building).
    if (!this.ep.done && this.endSupported && this.ep.firstSpeechAt != null
      && now - this.lastWordsAt >= STABLE_END_MS && this.ep.silenceMs >= STABLE_QUIET_MS) {
      this.ep = { ...this.ep, done: true };
      this.endedBy = 'stable';
    }
    return !was && this.ep.done;
  }
  /** A recognition result. Returns true once, when a [CUE] has been reached:
   *  the turn ends right there, without waiting for silence. */
  transcript(text: string, now = Date.now()): boolean {
    this.contentSignal = true;
    if (text.trim()) this.heard = true;
    this.lastWordsAt = now;
    const heard = tokens(text);
    for (const w of heard) this.heardWords.add(w);
    this.coverage = this.words.length ? this.words.filter((w) => this.heardWords.has(w)).length / this.words.length : 0;
    if (this.coverage >= LINE_COMPLETE_COVERAGE) this.lineComplete = true;
    const ev = endingEvidence(this.words, heard);
    this.matched = ev.matched;
    this.lastMatched = ev.lastMatched;
    this.endingRun = ev.endingRun;
    if (ev.supported) this.endSupported = true;
    if (!this.cue || this.ep.done || !this.endSupported) return false;
    this.ep = { ...this.ep, done: true };
    this.endedBy = 'cue';
    return true;
  }
  /** Counts for diagnostics (no words). */
  stats() {
    return {
      words: this.words.length, matched: this.matched, cover: Math.round(this.coverage * 100) / 100,
      end: this.endSupported, last: this.lastMatched, endRun: this.endingRun, rule: this.endedBy,
      windowMs: this.ep.windowMs, speechMs: Math.round(this.ep.speechMs),
      vad: this.lastVad == null ? null : Math.round(this.lastVad * 100) / 100,
    };
  }
  /** The line has been said through to its ending, in order (not merely
   *  covered). Lets a screen end the turn from recognition alone, with no
   *  audio level — needed in Self-Tape, where the camera owns the mic. */
  reachedEnd(): boolean {
    return this.endSupported;
  }
  /** Recognition stopped: fall back to the time-only rule, as the web does. */
  speechLost() { this.contentSignal = false; }
}

// ── Script markers and grammar ───────────────────────────────────────────

/** "[CUE]" written inside one of your lines: the partner comes in as soon as
 *  you reach it. Returns the line without the marker, and how many of its
 *  words come before it (0: no marker, or nothing before it). */
export function splitCue(text: string): { text: string; cueAfter: number } {
  const m = /\s*\[cue\]\s*/i.exec(text);
  if (!m) return { text, cueAfter: 0 };
  const before = text.slice(0, m.index).trim();
  const after = text.slice(m.index + m[0].length).trim();
  return { text: [before, after].filter(Boolean).join(' '), cueAfter: before ? before.split(/\s+/).length : 0 };
}

/** A beat or pause marked on a line (the parser keeps "(beat)" as direction). */
export const hasBeat = (l: { action?: string; deliveryNote?: string; note?: string }): boolean =>
  /\b(beat|pause)\b/i.test(`${l.action ?? ''} ${l.deliveryNote ?? ''} ${l.note ?? ''}`);

/** The recognizer grammar for a line (Vosk): the whole line, each of its
 *  words, every spelling of any sound in it ("hmm" → hm, mm, mhm…; Vosk
 *  skips spellings it doesn't know), and "[unk]" for anything else said.
 *  Null when it has no words. */
export function lineGrammar(text: string): string | null {
  const w = tokens(text);
  if (!w.length) return null;
  const spellings = w.flatMap((t) => INTERJECTION_SPELLINGS[interjection(t) ?? ''] ?? []);
  return JSON.stringify([...new Set([w.join(' '), ...w, ...spellings]), '[unk]']);
}

/** Whether the actor's lines are English (Vosk's model), from how many of
 *  their words are among the most common English ones. */
// ponytail: stopword heuristic, no script language field yet; use the script's language once the API has one.
const ENGLISH_COMMON = new Set('the a an and or but i you he she it we they me him her us them my your his its our their is am are was were be been do does did have has had not no yes to of in on at for with from this that what who how why when where there here so if just all can will would could should don\'t i\'m it\'s you\'re okay oh well go get know like want come now out up'.split(' '));
export function looksEnglish(lines: string[]): boolean {
  const words = lines.flatMap(tokens);
  if (!words.length) return true;
  return words.filter((w) => ENGLISH_COMMON.has(w)).length / words.length >= 0.2;
}

// ── Word follower ─────────────────────────────────────────────────────────
// How far into the line the actor has got: the number of the line's words
// (punctuation-only tokens included as they're passed) up to the last one
// recognized. It only moves forward within a line — a recognizer revising a
// word, or starting a new segment, never un-highlights what was said — and
// it follows the line's order, so a repeated word ("no, no, no") or a word
// that also appears later in the line doesn't jump ahead.

/** Progress through `expected` given the latest `transcript`; never below `prev`.
 *  The transcript is aligned to a *prefix* of the line (edit distance over
 *  words, punctuation ignored): the prefix it fits best is how far the actor
 *  has got. Ties go to the prefix ending on the word just heard, then to the
 *  shorter one, so a single "no" in "No, no, no" is one word, not three. */
export function followProgress(expected: string, transcript: string, prev = 0): number {
  const raw = expected.trim().split(/\s+/).filter(Boolean);
  const exp: Array<{ w: string; at: number }> = [];
  raw.forEach((t, at) => { const w = norm(t); if (w) exp.push({ w, at }); });
  const spk = transcript.trim().split(/\s+/).map(norm).filter(Boolean);
  if (!exp.length || !spk.length) return prev;
  const n = exp.length, m = spk.length;
  // D[i][j]: edits between the line's first i words and the first j heard.
  const D = Array.from({ length: n + 1 }, (_, i) => { const r = new Array<number>(m + 1).fill(0); r[0] = i; return r; });
  for (let j = 0; j <= m; j++) D[0][j] = j;
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      D[i][j] = Math.min(D[i - 1][j] + 1, D[i][j - 1] + 1, D[i - 1][j - 1] + (exp[i - 1].w === spk[j - 1] ? 0 : 1));
  let best = 0;
  for (let i = 1; i <= n; i++) {
    const endsOnHeard = (k: number) => k > 0 && exp[k - 1].w === spk[m - 1];
    if (D[i][m] < D[best][m] || (D[i][m] === D[best][m] && endsOnHeard(i) && !endsOnHeard(best))) best = i;
  }
  // A misheard last word: the whole line fits as well as all but its end.
  if (best === n - 1 && D[n][m] <= D[n - 1][m] && m >= n) best = n;
  if (best === 0) return prev;
  let progress = exp[best - 1].at + 1;
  // Carry trailing punctuation ("…", "—") along with the word before it.
  while (progress < raw.length && !norm(raw[progress])) progress++;
  return Math.max(prev, progress);
}

// ── TTS payloads ──────────────────────────────────────────────────────────

const ctx = (l: ParsedLine | undefined) => (l ? `${l.speaker}: ${l.text}` : undefined);

export function ttsContext(lines: PlayableLine[], seq: number[], step: number) {
  const l = lines[seq[step]];
  return {
    text: l.text,
    speaker: l.speaker,
    contextBefore: ctx(lines[seq[step - 1]]),
    contextAfter: ctx(lines[seq[step + 1]]),
    action: [l.action, l.deliveryNote].filter((v) => v?.trim()).join('; ') || undefined,
    emotion: l.emotion,
    intensity: l.intensity,
    audioTags: l.audioTags,
  };
}

/** ≤4 spoken lines on one side of `idx`, "SPEAKER: text" joined, ≤2400 chars. */
export function sceneWindow(lines: PlayableLine[], idx: number, dir: -1 | 1): string | undefined {
  const picked: string[] = [];
  for (let i = idx + dir, n = 0; i >= 0 && i < lines.length && n < 4; i += dir, n++) {
    picked[dir < 0 ? 'unshift' : 'push'](`${lines[i].speaker}: ${lines[i].text}`);
  }
  while (picked.length && picked.join('\n').length > 2400) picked[dir < 0 ? 'shift' : 'pop']();
  return picked.length ? picked.join('\n') : undefined;
}

export const clip = (s: string | undefined, n: number) => (s && s.length > n ? s.slice(0, n) : s);

// ── Word diff (results page) ──────────────────────────────────────────────

export type WordStatus = 'matched' | 'changed' | 'missing';
export interface WordToken { text: string; status: WordStatus; spoken?: string }

const norm = (w: string) => w.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]/g, '');

export function wordDiff(expected: string, spoken: string): { words: WordToken[]; extras: string[] } {
  const exp = expected.trim().split(/\s+/).filter(Boolean);
  const spk = spoken.trim().split(/\s+/).filter(Boolean);
  const words: WordToken[] = exp.map((text) => ({ text, status: 'missing' }));
  const extras: string[] = [];
  if (!exp.length) return { words, extras: spk };
  if (!spk.length) return { words, extras };

  const a = exp.map(norm);
  const b = spk.map(norm);
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 0; i <= n; i++) dp[i][0] = i;
  for (let j = 0; j <= m; j++) dp[0][j] = j;
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));

  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1] && dp[i][j] === dp[i - 1][j - 1]) {
      words[i - 1].status = 'matched'; i--; j--;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      words[i - 1].status = 'changed'; words[i - 1].spoken = spk[j - 1]; i--; j--;
    } else if (j > 0 && dp[i][j] === dp[i][j - 1] + 1) {
      extras.unshift(spk[j - 1]); j--;
    } else {
      i--;
    }
  }
  // A token that is only punctuation ("—") can't be spoken; never flag it.
  for (const w of words) if (!norm(w.text)) w.status = 'matched';
  return { words, extras };
}

// ── Delivery parameter labels (results page) ──────────────────────────────

export const DELIVERY_PARAMS: Array<{ key: keyof DeliveryScores; label: string; short: string; category: string }> = [
  { key: 'paceRhythm', label: 'Pace & Rhythm', short: 'Pace', category: 'Vocal' },
  { key: 'pitchIntonation', label: 'Pitch & Intonation', short: 'Intonation', category: 'Vocal' },
  { key: 'volumeProjection', label: 'Volume & Projection', short: 'Projection', category: 'Vocal' },
  { key: 'toneTimbre', label: 'Tone & Timbre', short: 'Tone', category: 'Vocal' },
  { key: 'articulation', label: 'Articulation', short: 'Articulation', category: 'Vocal' },
  { key: 'subtextDelivery', label: 'Subtext Delivery', short: 'Subtext', category: 'Emotional & Interpretive' },
  { key: 'authenticity', label: 'Authenticity', short: 'Authenticity', category: 'Emotional & Interpretive' },
  { key: 'reactivity', label: 'Reactivity', short: 'Reactivity', category: 'Emotional & Interpretive' },
  { key: 'intentionClarity', label: 'Objective & Intention Clarity', short: 'Intention', category: 'Textual & Character' },
  { key: 'givenCircumstances', label: 'Given Circumstances', short: 'Circumstances', category: 'Textual & Character' },
  { key: 'memorization', label: 'Memorization Accuracy', short: 'Memorization', category: 'Technical' },
];

export const paramLabel = (key: string) => DELIVERY_PARAMS.find((p) => p.key === key)?.short || key;

// The web's buildPrepLines: the AI-spoken lines of a scene, each with its
// neighbours as context, in the shape /tts/preflight and /tts/pregenerate take.
export function buildPrepLines(
  ordered: ParsedLine[],
  isAi: (line: ParsedLine) => boolean,
  voiceOf: (speaker: string) => string
): PrepLine[] {
  const out: PrepLine[] = [];
  ordered.forEach((line, i) => {
    if (!isAi(line)) return;
    const prev = ordered[i - 1];
    const next = ordered[i + 1];
    out.push({
      text: line.text,
      voiceId: voiceOf(line.speaker),
      speaker: line.speaker,
      contextBefore: prev ? `${prev.speaker}: ${prev.text}` : undefined,
      contextAfter: next ? `${next.speaker}: ${next.text}` : undefined,
      action: [line.action, line.deliveryNote].filter((v) => v?.trim()).join('; ') || undefined,
      emotion: line.emotion,
      intensity: line.intensity,
      audioTags: line.audioTags,
    });
  });
  return out;
}
