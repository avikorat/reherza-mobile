// One runnable check for the Studio's take state machine and teleprompter
// placement: `node dev/check-studio.ts`.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { crc32 as nodeCrc32 } from 'node:zlib';
import { crc32, zipStore } from '../src/lib/zip.ts';
import { initialTake, reduceTake, takeControls, type Take, type TakeEvent } from '../src/lib/takeMachine.ts';
import { readClipStatus, stallVerdict } from '../src/lib/clipWatch.ts';
import { base64Bytes, decodeBase64, encodeBase64, inspectAudio, parseWav, wavFromPcm } from '../src/lib/audioFormat.ts';
import { prepareVoices } from '../src/lib/prepareVoices.ts';
import { applyResult, applyUtterance, baselineOf, commitInterim, emptyTranscript, emptyUtterances, lineText, type UtteranceState } from '../src/lib/transcript.ts';
import { leadingSilenceSeconds, levelWindow, rmsDb } from '../src/lib/pcm.ts';
import { cueText, parsePrompter, positionAfterDrag, prompterTop, PROMPTER_DEFAULTS } from '../src/lib/teleprompter.ts';

const step = (t: Take, e: TakeEvent) => reduceTake(t, e) ?? t;

// A whole take: count-in → partner → you → you → end.
let t = initialTake();
t = step(t, { type: 'COUNT_IN' });
assert.equal(t.state, 'countdown');
t = step(t, { type: 'ROLL', line: 0, mine: false });
assert.deepEqual(t, { state: 'partner-line', line: 0 });
t = step(t, { type: 'ADVANCE', from: 0, to: 1, mine: true });
assert.deepEqual(t, { state: 'user-line', line: 1 });

// Double tap on Next line with two of your lines in a row: the second tap
// carries the line it was pressed on (1) and is rejected once line 2 is up.
t = step(t, { type: 'ADVANCE', from: 1, to: 2, mine: true });
assert.deepEqual(t, { state: 'user-line', line: 2 });
assert.equal(reduceTake(t, { type: 'ADVANCE', from: 1, to: 2, mine: true }), null, 'double tap does not skip a line');
assert.equal(reduceTake(t, { type: 'ADVANCE', from: 2, to: 4, mine: true }), null, 'never jumps over a line');

// Pause keeps the line; resume replays it, never moves on; a second Resume is ignored.
t = step(t, { type: 'PAUSE' });
assert.deepEqual(t, { state: 'paused', line: 2 });
assert.equal(reduceTake(t, { type: 'PAUSE' }), null);
assert.equal(reduceTake(t, { type: 'ADVANCE', from: 2, to: 3, mine: false }), null, 'nothing advances while paused');
t = step(t, { type: 'RESUME', mine: true });
assert.deepEqual(t, { state: 'user-line', line: 2 });
assert.equal(reduceTake(t, { type: 'RESUME', mine: true }), null, 'double tap on Resume does not replay');

// A late "clip ended" for a line already left is ignored.
assert.equal(reduceTake(t, { type: 'ADVANCE', from: 0, to: 1, mine: true }), null);

// The end of the script finishes the take; the file then finalizes.
t = step(t, { type: 'ADVANCE', from: 2, to: 3, mine: null });
assert.equal(t.state, 'completing');
assert.equal(reduceTake(t, { type: 'FINISH' }), null, 'stop twice is one stop');
t = step(t, { type: 'FINALIZED' });
assert.equal(t.state, 'completed');
assert.equal(reduceTake(t, { type: 'FAIL' }), null, 'a finished take cannot fail afterwards');
assert.equal(reduceTake(t, { type: 'RESET', line: 0 }), null);

// Stop from paused; failure and reset.
let p = step(step(step(initialTake(), { type: 'COUNT_IN' }), { type: 'ROLL', line: 0, mine: true }), { type: 'PAUSE' });
assert.equal(step(p, { type: 'FINISH' }).state, 'completing');
p = step(p, { type: 'FAIL' });
assert.equal(p.state, 'error');
assert.deepEqual(step(p, { type: 'RESET', line: 0 }), { state: 'ready', line: 0 });
assert.equal(reduceTake(initialTake(), { type: 'ROLL', line: 0, mine: true }), null, 'no roll without a count-in');

// Skip is only for a paused line (the partner's audio failed), once.
{
  const paused: Take = { state: 'paused', line: 4 };
  assert.deepEqual(step(paused, { type: 'SKIP', from: 4, to: 5, mine: true }), { state: 'user-line', line: 5 });
  assert.equal(reduceTake(paused, { type: 'SKIP', from: 3, to: 4, mine: true }), null, 'a stale skip is ignored');
  assert.equal(reduceTake({ state: 'partner-line', line: 4 }, { type: 'SKIP', from: 4, to: 5, mine: true }), null, 'skip only from paused');
  assert.equal(step(paused, { type: 'SKIP', from: 4, to: 5, mine: null }).state, 'completing');
}

// Controls per state.
assert.deepEqual(takeControls('user-line'), { flip: true, pause: true, resume: false, stop: true, next: true });
assert.deepEqual(takeControls('partner-line'), { flip: true, pause: true, resume: false, stop: true, next: false });
assert.deepEqual(takeControls('paused'), { flip: true, pause: false, resume: true, stop: true, next: false });
assert.deepEqual(takeControls('countdown'), { flip: false, pause: false, resume: false, stop: false, next: false });
assert.deepEqual(takeControls('completing'), { flip: false, pause: false, resume: false, stop: false, next: false });

// Teleprompter settings survive bad storage.
assert.deepEqual(parsePrompter(null), PROMPTER_DEFAULTS);
assert.deepEqual(parsePrompter('not json'), PROMPTER_DEFAULTS);
const saved = parsePrompter(JSON.stringify({ textScale: 1.25, position: 0.2, opacity: 'high', context: 'none', compact: true, cueMode: 'cue', mirror: true, captions: false }));
assert.deepEqual(saved, { textScale: 1.25, position: 0.2, opacity: 'high', context: 'none', compact: true, cueMode: 'cue', mirror: true, captions: false });
const bad = parsePrompter(JSON.stringify({ textScale: 9, position: 7, opacity: 'neon', compact: 'yes' }));
assert.equal(bad.textScale, 1);
assert.equal(bad.position, 1, 'out-of-range position is clamped');
assert.equal(bad.opacity, 'medium');
assert.equal(bad.compact, false);

// Placement stays inside the region on any screen.
assert.equal(prompterTop(0, 600, 200), 0);
assert.equal(prompterTop(1, 600, 200), 400, 'bottom sits on the controls, not under them');
assert.equal(prompterTop(1, 300, 400), 0, 'a box taller than the region is pinned to the top');
assert.equal(positionAfterDrag(400, -200, 600, 200), 0.5);
assert.equal(positionAfterDrag(400, 900, 600, 200), 1, 'dragging past the controls stops at the bottom');
assert.equal(positionAfterDrag(0, -50, 600, 200), 0, 'dragging past the status marks stops at the top');

assert.equal(cueText('Get out of my house', 'cue'), 'Get …');
assert.equal(cueText('Get out', 'hide'), '• • •');
// Partner playback: only audio that was heard playing and then finished
// counts as spoken; anything else is retried or reported, never skipped.
assert.deepEqual(readClipStatus(false, false, { playing: false }), { kind: 'none' }, 'loading is not a failure yet');
assert.deepEqual(readClipStatus(false, false, { playing: true }), { kind: 'started' });
assert.deepEqual(readClipStatus(false, false, { error: 'decoder' }), { kind: 'end', end: 'retry' }, 'error before any sound → retry');
assert.deepEqual(readClipStatus(false, false, { didJustFinish: true }), { kind: 'end', end: 'retry' }, '"finished" without sound is not spoken');
assert.deepEqual(readClipStatus(true, false, { didJustFinish: true }), { kind: 'end', end: 'ended' });
assert.deepEqual(readClipStatus(true, false, { error: 'x' }), { kind: 'end', end: 'error' });
assert.deepEqual(readClipStatus(true, false, { playing: false }), { kind: 'arm-stall' }, 'paused after starting → decide shortly');
assert.deepEqual(readClipStatus(true, true, { playing: false }), { kind: 'none' }, 'one pending verdict at a time');
assert.deepEqual(readClipStatus(true, false, { playing: false, isBuffering: true }), { kind: 'none' }, 'buffering is not an interruption');
assert.deepEqual(readClipStatus(true, true, { playing: true }), { kind: 'playing' }, 'resumed → clears the verdict');
assert.equal(stallVerdict(false, true), 'resume', 'a brief focus grab gets one resume');
assert.equal(stallVerdict(true, true), 'interrupted');
assert.equal(stallVerdict(false, false), 'interrupted', 'app in the background → interrupted');
// TTS payloads: real container from the bytes; a streaming WAV header repaired.
{
  const wav = (pcmBytes: number, riff: number, data: number, extra = Buffer.alloc(0)) => {
    const h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(riff, 4); h.write('WAVE', 8);
    h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
    h.writeUInt32LE(24000, 24); h.writeUInt32LE(48000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
    h.write('data', 36); h.writeUInt32LE(data, 40);
    return Buffer.concat([h, Buffer.alloc(pcmBytes, 7), extra]);
  };
  // Base64 helpers agree with Node's.
  const sample = Buffer.from([0, 1, 2, 250, 251, 252, 253]);
  assert.equal(encodeBase64(new Uint8Array(sample)), sample.toString('base64'));
  assert.deepEqual(Buffer.from(decodeBase64(sample.toString('base64'))), sample);

  // A streaming encoder's placeholders (0xFFFFFFFF) on a 20 000-byte body.
  const streamed = wav(20000, 0xffffffff, 0xffffffff).toString('base64');
  const s1 = inspectAudio(streamed);
  assert.equal(s1.container, 'wav');
  assert.deepEqual([s1.wav!.sampleRate, s1.wav!.channels, s1.wav!.bitsPerSample, s1.wav!.format], [24000, 1, 16, 1]);
  assert.ok(s1.fixedBase64, 'placeholder sizes are repaired');
  const fixed = Buffer.from(s1.fixedBase64!, 'base64');
  assert.equal(fixed.length, 20044, 'repair keeps every byte');
  assert.equal(fixed.readUInt32LE(4), 20036);
  assert.equal(fixed.readUInt32LE(40), 20000);
  assert.deepEqual(fixed.subarray(44), Buffer.alloc(20000, 7), 'audio after the header is untouched');
  assert.equal(base64Bytes(s1.fixedBase64!), 20044);

  // Size 0 (header written before any audio) is repaired too.
  assert.equal(Buffer.from(inspectAudio(wav(5000, 0, 0).toString('base64')).fixedBase64!, 'base64').readUInt32LE(40), 5000);
  // A correct header is left alone, as is a data size smaller than the file (a LIST chunk after the data).
  assert.equal(inspectAudio(wav(5000, 5036, 5000).toString('base64')).fixedBase64, undefined);
  const tail = Buffer.concat([Buffer.from('LIST'), Buffer.from([4, 0, 0, 0]), Buffer.from('INFO')]);
  assert.equal(inspectAudio(wav(5000, 5036 + 12, 5000, tail).toString('base64')).fixedBase64, undefined);
  // An odd number of bytes for 16-bit audio: the size covers whole samples only.
  assert.equal(Buffer.from(inspectAudio(wav(4999, 0, 0).toString('base64')).fixedBase64!, 'base64').readUInt32LE(40), 4998);
  // The declared type doesn't decide the extension: the bytes do.
  assert.equal(inspectAudio(Buffer.from('ID3\x04\x00rest-of-mp3').toString('base64')).container, 'mp3');
  assert.equal(inspectAudio(Buffer.from([0xff, 0xfb, 0x90, 0x64, 1, 2]).toString('base64')).container, 'mp3');
  assert.equal(inspectAudio(Buffer.from('OggS\x00\x02rest').toString('base64')).container, 'ogg');
  assert.equal(parseWav(new Uint8Array(Buffer.from('not audio'))), null);
  // The mic's backup copy of a line (engine.ts): a WAV native players and the server read.
  const backup = wavFromPcm([new Float32Array([0, 0.5, -1]), new Float32Array([2])], 16000);
  assert.deepEqual(parseWav(backup), { format: 1, channels: 1, sampleRate: 16000, bitsPerSample: 16, riffSize: 44, dataOffset: 44, dataSize: 8 });
  assert.deepEqual([...new Int16Array(backup.buffer.slice(44))], [0, 16384, -32767, 32767], 'samples in order, clamped');
  assert.equal(inspectAudio(encodeBase64(backup)).container, 'wav');
  // Base64 across chunk boundaries matches Node's own encoder.
  const big = new Uint8Array(40000).map((_, i) => (i * 37) & 255);
  for (const n of [0, 1, 2, 3, 12287, 12288, 12289, 40000]) assert.equal(encodeBase64(big.subarray(0, n)), Buffer.from(big.subarray(0, n)).toString('base64'), `base64 of ${n} bytes`);
}
// Voice preparation (the web's loop): wait for the whole batch, then return.
{
  const waits: number[] = [];
  const deps = {
    wait: async (ms: number) => { waits.push(ms); },
    codeOf: (e: unknown) => (e as { code?: string })?.code,
    fail: (status: number, message: string) => Object.assign(new Error(message), { status }),
  };
  const server = (rounds: Array<object | Error>) => {
    let i = 0;
    return async () => { const r = rounds[Math.min(i++, rounds.length - 1)]; if (r instanceof Error) throw r; return r; };
  };
  const busy = Object.assign(new Error('busy'), { code: 'preparation_busy' });
  const inProgress = (ready: number) => ({ ready: false, code: 'preparation_in_progress', total: 4, generated: ready, cached: 0 });

  const ok = await prepareVoices(server([inProgress(1), inProgress(1), busy, inProgress(3), { ready: true, total: 4, generated: 4, cached: 0 }]), deps);
  assert.equal(ok.ready, true, 'waits through in-progress and a busy round until ready');
  assert.deepEqual(waits, [750, 4000], 'waits when progress stalls and when busy');

  waits.length = 0;
  const late = await prepareVoices(server([busy, busy, { ready: true, total: 4, generated: 4, cached: 0 }]), deps);
  assert.equal(late.ready, true, 'a busy first round (the server at capacity) is waited out');
  assert.deepEqual(waits, [4000, 4000]);
  await assert.rejects(prepareVoices(server([inProgress(0), busy, busy, busy, busy]), deps), /busy/, 'at most three busy retries');
  await assert.rejects(
    prepareVoices(server([{ ready: false, code: 'insufficient_voice_allowance', error: 'Out of credits' }]), deps),
    (e: Error & { status?: number }) => e.message === 'Out of credits' && e.status === 402,
    "a credit refusal keeps the server's wording"
  );
  await assert.rejects(prepareVoices(server([inProgress(1)]), deps, undefined, 5), /longer than expected/, 'gives up after the round limit');
}
// One recognizer for the whole take, sliced per line.
{
  let t = emptyTranscript();
  t = applyResult(t, 'where were you', false);         // the partner, still in progress
  const b = baselineOf(t);                              // your line begins here
  t = applyResult(t, 'where were you last night', true); // the partner's segment finishes late
  assert.equal(lineText(t, b), 'last night', "a late partner tail can leak a word or two, but what came before the line can't");
  const b2 = baselineOf(t);
  assert.equal(lineText(t, b2), '');
  t = applyResult(t, 'i was', false);
  assert.equal(lineText(t, b2), 'i was', 'the actor is followed from the first partial');
  t = applyResult(t, 'i was at home', true);
  t = applyResult(t, 'all night', false);
  assert.equal(lineText(t, b2), 'i was at home all night', 'segments join up');
  // Words that run on into the segment in progress at the line's start still count.
  let u = applyResult(emptyTranscript(), 'see you', false);
  const b3 = baselineOf(u);
  u = applyResult(u, 'see you tomorrow then', false);
  assert.equal(lineText(u, b3), 'tomorrow then');
  // A restart keeps what was in progress.
  u = commitInterim(u);
  u = applyResult(u, 'okay', false);
  assert.equal(lineText(u, b3), 'tomorrow then okay');
}
// Raw-audio helpers (engine and cloud stream).
{
  const rate = 16000;
  const clip = new Float32Array(rate); // 1 s
  for (let i = 4800; i < rate; i++) clip[i] = 0.3 * Math.sin(i / 5); // sound from 300 ms
  const lead = leadingSilenceSeconds(clip, rate);
  assert.ok(Math.abs(lead - 0.28) < 0.005, 'skips the leading silence, keeping a 20 ms pad');
  assert.equal(leadingSilenceSeconds(new Float32Array(rate), rate), 0, 'an all-quiet opening is not skipped');
  const loud = new Float32Array(rate * 2); loud.fill(0); for (let i = rate * 1.5; i < loud.length; i++) loud[i] = 0.5;
  assert.equal(leadingSilenceSeconds(loud, rate), 0, 'never skips more than a second');
  assert.equal(leadingSilenceSeconds(new Float32Array([0.5, 0.5]), rate), 0, 'sound at once: nothing skipped');

  assert.equal(rmsDb(new Float32Array(320)), -160, 'digital silence');
  assert.equal(Math.round(rmsDb(new Float32Array(320).fill(1))), 0, 'full scale is 0 dBFS');
  assert.equal(Math.round(rmsDb(new Float32Array(320).fill(0.1))), -20);

  const levels: number[] = [];
  const feed = levelWindow(50, (db) => levels.push(Math.round(db)));
  for (let k = 0; k < 10; k++) feed(new Float32Array(320).fill(0.1), rate, k * 20); // ten 20 ms frames
  assert.equal(levels.length, 3, '20 ms frames are grouped into ~50 ms readings (a reading per 3 frames)');
  assert.equal(levels[0], -20);
}
// on-device engine utterances onto per-line transcripts.
{
  const step = (s: UtteranceState, id: string, text: string, final: boolean) => applyUtterance(s, id, text, final) ?? s;
  let s = emptyUtterances();
  s = step(s, 'a', 'where were', false);                   // the partner, picked up by the mic
  const b = baselineOf(s.t);                              // your line begins
  s = step(s, 'a', 'where were you', true);               // the partner's utterance completes late
  s = step(s, 'b', 'i was', false);
  assert.equal(lineText(s.t, b), 'you i was', 'only a late tail of the partner can leak, then your words');
  const b2 = baselineOf(s.t);
  s = step(s, 'b', 'i was home', true);
  assert.equal(applyUtterance(s, 'b', 'i was home again', false), null, 'a late refresh of a finished utterance is ignored');
  s = step(s, 'c', 'all', false);
  s = step(s, 'd', 'night', false);                       // a new one before 'c' was marked complete
  assert.equal(lineText(s.t, b2), 'home all night', 'the earlier utterance is kept when a new one starts');
}
// Self-Tape on iOS needs the expo-camera patch (patches/, applied by
// postinstall): without it the camera takes the mic from the recognizer.
assert.match(
  readFileSync(new URL('../node_modules/expo-camera/ios/Current/CameraSessionManager.swift', import.meta.url), 'utf8'),
  /automaticallyConfiguresApplicationAudioSession = false/,
  'expo-camera patch missing: run `npx patch-package` (installs apply it via postinstall)'
);
// The diagnostics bundle (lib/zip): a zip that unzip accepts, holding the files as given.
{
  const data = new Uint8Array(70000).map((_, i) => (i * 131) & 255);
  assert.equal(crc32(data), nodeCrc32(data), 'crc32 matches zlib');
  const zip = zipStore([{ name: 'diag.log', data: new TextEncoder().encode('{"event":"x"}') }, { name: 'audio/1-line.wav', data }]);
  const file = `${mkdtempSync(`${tmpdir()}/rz-zip-`)}/b.zip`;
  writeFileSync(file, zip);
  assert.match(execFileSync('unzip', ['-t', file]).toString(), /No errors detected/);
  assert.deepEqual(new Uint8Array(execFileSync('unzip', ['-p', file, 'audio/1-line.wav'])), data, 'audio comes back byte for byte');
}
console.log('studio helpers ok');
