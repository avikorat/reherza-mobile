// One runnable check for the rehearsal helpers: `node dev/check-rehearsal.ts`.
import assert from 'node:assert/strict';
import { buildSequence, endingEvidence, feedEndpointer, feedLevel, findRedoStep, followProgress, hasBeat, interjection, wordsMatch, lineCoverage, lineGrammar, looksEnglish, LineTurn, newEndpointer, newLevelGate, silenceWindowMs, splitCue, tokens, volumeToDb, wordDiff, sceneWindow } from '../src/lib/rehearsal.ts';
import type { PlayableLine } from '../src/types.ts';

const L = (i: number, mine: boolean, text = 'one two three four'): PlayableLine =>
  ({ lineIndex: i, speaker: mine ? 'ME' : 'AI', text, mine });
const lines = [L(0, false), L(1, true), L(2, false), L(3, true), L(4, false)];

assert.deepEqual(buildSequence(lines), [0, 1, 2, 3, 4]);
assert.deepEqual(buildSequence(lines, [3]), [2, 3], 'focus keeps the cue line');
assert.deepEqual(buildSequence(lines, [99]), [0, 1, 2, 3, 4], 'bad focus falls back');
assert.equal(findRedoStep([0, 1, 2, 3, 4], lines, 2), 1);
assert.equal(findRedoStep([0, 1, 2, 3, 4], lines, 0), 0);

assert.equal(silenceWindowMs(100, 1440), 10000, 'barely spoken → give up window');
assert.equal(silenceWindowMs(700, 1440), 1000, 'partly spoken → patient');
assert.equal(silenceWindowMs(1200, 1440), 500, 'mostly spoken → quick');

assert.equal(silenceWindowMs(700, 1440, 1000, { contentSignal: true, coverage: 0.5 }), 1000, 'recognition alive → patient');
assert.equal(silenceWindowMs(1200, 1440, 1000, { contentSignal: true, coverage: 0.5 }), 1000, 'web: recognition alive overrides mostly-spoken');
assert.equal(silenceWindowMs(100, 1440, 1000, { lineComplete: true }), 500, 'line heard through → snappy');
assert.equal(silenceWindowMs(100, 1440, 1000, { coverage: 0.3 }), 1000, 'some words heard → not the give-up window');

let e = newEndpointer();
for (let t = 0; t < 1500; t += 100) e = feedEndpointer(e, true, 100, t, 1440);
assert.equal(e.done, false);
for (let t = 1500; t < 2100; t += 100) e = feedEndpointer(e, false, 100, t, 1440);
assert.equal(e.done, true, 'ends after 500 ms of silence once mostly spoken');
assert.equal(e.longPauses, 0);
let q = newEndpointer();
for (let t = 0; t < 1000; t += 100) q = feedEndpointer(q, false, 100, t, 1440);
assert.equal(q.done, false, 'silence before any speech never ends the turn');

// Level gate: learns the room, follows a noise change, has hysteresis.
let g = newLevelGate();
for (let t = 0; t < 1000; t += 100) g = feedLevel(g, -55, t);
assert.equal(g.speaking, false, 'room noise is not speech');
g = feedLevel(g, -20, 1000);
assert.equal(g.speaking, true, 'a clear rise is speech');
g = feedLevel(g, -45, 1100);
assert.equal(g.speaking, true, 'hysteresis: a dip between words stays speech');
g = feedLevel(g, -55, 1200);
assert.equal(g.speaking, false, 'back at the floor is silence');
for (let t = 1300; t < 6000; t += 100) g = feedLevel(g, -30, t);
assert.equal(g.speaking, false, 'a louder room becomes the new floor');
assert.equal(feedLevel(g, -160, 6000).speaking, false, 'no-data frames are silence');
// A jittery source (Android recognizer volume): rare deep dips don't drag the
// floor down, so ordinary noise doesn't read as speech.
let j = newLevelGate();
for (let t = 0; t < 5000; t += 100) j = feedLevel(j, t % 1500 === 0 ? -60 : -48 + (t % 300) / 100, t);
assert.equal(j.speaking, false, 'jittery noise with occasional dips is not speech');
j = feedLevel(j, -20, 5000);
assert.equal(j.speaking, true, 'speech still clears it');
assert.equal(Math.round(volumeToDb(10)), 0);
assert.equal(Math.round(volumeToDb(-2)), -60);

// A whole turn, the web's way: a line heard through ends 500 ms after you stop.
const run = (text: string, transcript: string, speakMs: number, withSpeech: boolean) => {
  const gate = { current: newLevelGate() };
  const turn = new LineTurn(text, 360 * tokens(text).length, 1000, gate);
  let t = 0;
  for (; t < 800; t += 100) turn.level(-55, t);           // room before the line
  for (; t < 800 + speakMs; t += 100) {
    turn.level(t % 300 === 0 ? -40 : -15, t);             // speech with dips between words
    if (withSpeech) turn.transcript(transcript.split(' ').slice(0, Math.ceil(((t - 800) / speakMs) * transcript.split(' ').length)).join(' '));
  }
  const stoppedAt = t;
  for (; t < stoppedAt + 12000; t += 100) if (turn.level(-55, t)) return t - stoppedAt;
  return -1;
};
const line = "I told you I'd be back before midnight.";
assert.ok(run(line, "i told you i'd be back before midnight", 2500, true) <= 600, 'said through → ~500 ms');
assert.ok(run(line, 'i told you', 900, true) >= 900 && run(line, 'i told you', 900, true) <= 1100, 'half said, recognition alive → patient 1 s');
assert.ok(run(line, '', 300, false) >= 9900, 'barely started → waits up to 10 s');
assert.equal(lineCoverage('I said I would be back by midnight', tokens(line)), 4 / 8);
assert.equal(lineCoverage('i’d be', tokens("I'd be")), 1, 'curly apostrophes match');
{
  const turn = new LineTurn('one two three four five', 1800, 1000, { current: newLevelGate() });
  turn.transcript('one two three');
  turn.transcript('four five');           // a segment reset drops the earlier words
  assert.equal(turn.coverage, 1, 'coverage keeps every word heard this turn');
  assert.equal(turn.lineComplete, true);
}

const d = wordDiff("I thought you weren't coming.", "I thought you weren't gonna come");
assert.deepEqual(d.words.map((w) => w.status), ['matched', 'matched', 'matched', 'matched', 'changed']);
assert.deepEqual(d.extras, ['gonna']);
assert.deepEqual(wordDiff('And no — I did.', 'and no i did').words.map((w) => w.status), ['matched', 'matched', 'matched', 'matched', 'matched']);
assert.equal(sceneWindow(lines, 2, -1), 'AI: one two three four\nME: one two three four');

// Word follower: forward-only, in line order, tolerant of misheard words.
{
  const l = "No, no, no — I told you I'd be back.";
  assert.equal(followProgress(l, ''), 0);
  assert.equal(followProgress(l, 'no'), 1);
  assert.equal(followProgress(l, 'no no no'), 4, 'repeated words advance one by one; the dash rides along');
  assert.equal(followProgress(l, 'no no no I told', 0), 6);
  assert.equal(followProgress(l, 'no', 6), 6, 'a recognizer revision never moves it back');
  assert.equal(followProgress(l, "no no no i told you i'd be back"), 10, 'whole line');
  assert.equal(followProgress(l, 'no no no i told you id be bach'), 10, 'a misheard last word still ends it');
  assert.equal(followProgress('Get back to the back room', 'back'), 2, 'a word that repeats later aligns to its first place');
  assert.equal(followProgress('Hello there', 'something else entirely'), 0, 'unrelated speech does not move it');
}
// Cue timing additions (docs/Speech Recognition and Cue Timing).
assert.equal(silenceWindowMs(300, 800, 1000, { contentSignal: true, shortLine: 1 }), 500, 'one-word line, nothing recognized, a burst of speech → 500 ms');
assert.equal(silenceWindowMs(300, 800, 2000, { contentSignal: true, shortLine: 2 }), 800, 'two-word line → 800 ms');
assert.equal(silenceWindowMs(100, 800, 1000, { contentSignal: true, shortLine: 1 }), 10000, 'a click is not a burst of speech');
assert.equal(silenceWindowMs(1500, 2880, 2000, { contentSignal: true, coverage: 0.75 }), 1500, 'weak completion: most of the line, Self-Tape waits 1.5 s, not 2');
assert.equal(silenceWindowMs(1500, 2880, 1000, { contentSignal: true, coverage: 0.75 }), 1000, 'never slower than patience');
assert.equal(silenceWindowMs(1500, 2880, 1000, { contentSignal: true, coverage: 0.5, beat: true }), 2500, 'a marked beat gets more room');
assert.equal(silenceWindowMs(1500, 2880, 1000, { contentSignal: true, lineComplete: true, beat: true }), 500, 'but not once the line is said');

assert.deepEqual(splitCue('But I thought [CUE] you'), { text: 'But I thought you', cueAfter: 3 });
assert.deepEqual(splitCue('But I thought you—'), { text: 'But I thought you—', cueAfter: 0 }, 'a dash is not a cue');
assert.deepEqual(splitCue('[cue] Wait'), { text: 'Wait', cueAfter: 0 });
assert.equal(hasBeat({ action: '(beat)' }), true);
assert.equal(hasBeat({ deliveryNote: 'a long pause, then' }), true);
assert.equal(hasBeat({ action: 'beaten down' }), false);
assert.equal(lineGrammar("I never said that."), JSON.stringify(['i never said that', 'i', 'never', 'said', 'that', '[unk]']));
assert.equal(lineGrammar('No, no, no!'), JSON.stringify(['no no no', 'no', '[unk]']));
assert.equal(lineGrammar('—'), null);
{
  // A [CUE] ends the turn as soon as the words before it are heard, with no silence.
  const turn = new LineTurn('But I thought you', 1440, 1000, { current: newLevelGate() }, { cueAfter: 3 });
  assert.equal(turn.transcript('but i'), false);
  assert.equal(turn.transcript('but i thought'), true, 'cue reached');
  assert.equal(turn.transcript('but i thought you'), false, 'only once');
  assert.equal(turn.level(-20, 5000), false, 'and the level clock does not end it again');
  const plain = new LineTurn('But I thought you', 1440, 1000, { current: newLevelGate() });
  assert.equal(plain.transcript('but i thought you'), false, 'no marker: silence still ends it');
}
{
  // With a VAD, it decides "speaking": loud noise isn't speech, quiet speech is.
  const gate = { current: newLevelGate() };
  const turn = new LineTurn('one two three', 1080, 1000, gate);
  turn.level(-20, 100, 0.1);
  assert.equal(gate.current.speaking, false, 'loud, but the VAD says no speech');
  turn.level(-55, 200, 0.6);
  assert.equal(gate.current.speaking, true, 'quiet, but speech');
  turn.level(-55, 300, 0.4);
  assert.equal(gate.current.speaking, true, 'holds down to 0.35');
  turn.level(-55, 400, 0.3);
  assert.equal(gate.current.speaking, false);
}
assert.equal(looksEnglish(["I never said that. You know it's true.", 'Get out of here!']), true);
assert.equal(looksEnglish(["Je n'ai jamais dit ça.", 'Sors d’ici, maintenant !']), false);
assert.equal(looksEnglish(['¿Dónde estabas anoche?', 'No lo sé, de verdad.']), false);
{
  // reachedEnd: true only once the line is said through to its LAST word, so
  // Self-Tape can end a turn from recognition with no audio level.
  const turn = new LineTurn('I never said that', 1440, 1000, { current: newLevelGate() });
  turn.transcript('i never said');
  assert.equal(turn.reachedEnd(), false, 'most of the line, but not the last word');
  turn.transcript('i never said that');
  assert.equal(turn.reachedEnd(), true, 'last word heard');
  const partial = new LineTurn('one two three four five', 1800, 1000, { current: newLevelGate() });
  partial.transcript('one two');
  assert.equal(partial.reachedEnd(), false, 'coverage below complete and no last word');
}
// Ending evidence: the line aligned in order to what was heard.
{
  const w = (s: string) => tokens(s);
  assert.equal(endingEvidence(w('I never said that'), w('i never said that')).supported, true, 'whole line');
  assert.equal(endingEvidence(w('I never said that'), w('i never said')).supported, false, 'stopped before the last word');
  assert.equal(endingEvidence(w('I never said that'), w('i uh never said that')).supported, true, 'a filler in the middle is fine');
  assert.equal(endingEvidence(w('I said no, and I meant no'), w('i said no')).supported, false, 'an early "no" is not the ending');
  assert.equal(endingEvidence(w('No, no, no'), w('no no')).supported, false, 'two of three repeats');
  assert.equal(endingEvidence(w('No, no, no'), w('no no no')).supported, true);
  assert.equal(endingEvidence(w('See you tomorrow'), w('see you tomorow')).supported, true, 'a slightly misheard long word');
  assert.equal(endingEvidence(w('Get out'), w('get out')).supported, true, 'two-word line: both words');
  assert.equal(endingEvidence(w('Get out'), w('out')).supported, false);
  assert.equal(wordsMatch('cat', 'cap'), false, 'short words must match exactly');
  assert.equal(wordsMatch('tomorrow', 'tomorow'), true);
  assert.equal(silenceWindowMs(1500, 1440, 1000, { endSupported: true, contentSignal: true }), 250, 'ending heard → 250 ms');
}
{
  // End to end: the partner is cued 250 ms after the actor stops once the
  // line's ending was heard — versus a full second when it was not.
  const run = (said: string) => {
    const turn = new LineTurn('I never said that', 1440, 1000, { current: newLevelGate() });
    let t = 1000;
    for (let k = 0; k < 20; k++) { turn.level(-30, t, 0.9); t += 50; }
    const lastSpeech = t - 50;
    turn.transcript(said);
    for (let k = 0; k < 60; k++) { if (turn.level(-60, t, 0.05)) return t - lastSpeech; t += 50; }
    return -1;
  };
  assert.equal(run('i never said that'), 250, 'ending heard: 250 ms');
  assert.ok(run('i never said') >= 1000, 'ending not heard: waits patience');
}
// Sounds ("Hmm.") — device: a hum took 9.6 s to register in the Rehearsal Room.
{
  assert.equal(interjection('hm'), 'hmm');
  assert.equal(interjection('mm'), 'hmm');
  assert.equal(interjection('mhm'), 'hmm');
  assert.equal(interjection('um'), 'uh');
  assert.equal(interjection('him'), null, 'a real word is not a sound');
  assert.equal(interjection('no'), null);
  assert.equal(interjection('home'), null);
  assert.equal(wordsMatch('hmm', 'hm'), true, 'the script and the recognizer spell the hum differently');
  assert.equal(wordsMatch('hmm', 'him'), false);
  assert.equal(endingEvidence(tokens('Hmm.'), tokens('mm')).supported, true);
  const g = JSON.parse(lineGrammar('Hmm.') as string) as string[];
  assert.ok(g.includes('hm') && g.includes('mm'), 'the recognizer is offered every spelling');
  const hum = (text: string) => {
    const turn = new LineTurn(text, 800, 1000, { current: newLevelGate() });
    let t = 1000;
    for (let k = 0; k < 30; k++) { turn.level(-60, t, 0.05); t += 50; }  // room tone
    for (let k = 0; k < 10; k++) { turn.level(-30, t, 0.1); t += 50; }   // a hum the VAD calls "not speech"
    const lastHum = t - 50;
    for (let k = 0; k < 60; k++) { if (turn.level(-60, t, 0.05)) return t - lastHum; t += 50; }
    return -1;
  };
  assert.equal(hum('Hmm.'), 500, 'a one-word sound line: the hum counts, 500 ms after it');
  assert.equal(hum('I never said that at all'), -1, 'on a real line, loudness the VAD rejects is not speech');
}
// After the ending is heard, the turn ends promptly even when room noise
// keeps flicking the VAD (device: 0.9-1.1 s between the last word and the turn end).
{
  const flicker = (said: string) => {
    const turn = new LineTurn('I never said that', 1440, 1000, { current: newLevelGate() });
    let t = 1000;
    for (let k = 0; k < 20; k++) { turn.level(-30, t, 0.9); t += 50; }
    turn.transcript(said, t - 50);
    for (let k = 0; k < 60; k++) {
      if (turn.level(-50, t, k % 4 === 0 ? 0.6 : 0.2)) return { at: t, rule: turn.endedBy };
      t += 50;
    }
    return null;
  };
  assert.deepEqual(flicker('i never said that'), { at: 2350, rule: 'stable' }, '400 ms after the last word, at the first 150 ms of quiet');
  assert.equal(flicker('i never said'), null, 'ending not heard: flicker keeps the turn open');
  // The low-confidence tail (0.35-0.5) no longer holds the turn open once the ending is heard.
  const turn = new LineTurn('I never said that', 1440, 1000, { current: newLevelGate() });
  let t = 1000;
  for (let k = 0; k < 20; k++) { turn.level(-30, t, 0.9); t += 50; }
  const lastSpeech = t - 50;
  turn.transcript('i never said that', lastSpeech);
  let ended = -1;
  for (let k = 0; k < 40 && ended < 0; k++) { if (turn.level(-50, t, 0.42)) ended = t - lastSpeech; t += 50; }
  assert.equal(ended, 250, 'VAD at 0.42 after the ending: quiet, 250 ms');
}
// Long lines: 12 of 17 words heard, last two in order → the ending counts.
{
  const line = tokens('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen');
  const heard = tokens('one two four five seven eight ten eleven thirteen fifteen sixteen seventeen');
  assert.equal(endingEvidence(line, heard).supported, true);
  assert.equal(endingEvidence(line, tokens('one two three four five six seven eight nine ten sixteen seventeen')).supported, true);
  assert.equal(endingEvidence(line, tokens('sixteen seventeen')).supported, false, 'only the last two words: not enough');
}
console.log('rehearsal helpers ok');
