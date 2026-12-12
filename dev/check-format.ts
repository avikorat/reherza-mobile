// Run: node dev/check-format.ts — the display rules shared with the web.
import assert from 'node:assert/strict';
import { billingPeriodLabel, purchaseMessage, creditsLabel, formatCredits, formatScriptTitle, parseProgressPercent, parseProgressStage, sentenceCase, spokenDialogue, spokenDialogueCount, toE164 } from '../src/lib/format.ts';

assert.equal(formatScriptTitle('BCPE_CHARLIE_Sides_9.pdf'), 'BCPE Charlie Sides 9');
assert.equal(formatScriptTitle('openingNight-act2.docx'), 'Opening Night Act 2');
assert.equal(formatScriptTitle('  '), 'Untitled');
assert.equal(formatCredits(5750), '5.75');
assert.equal(formatCredits(999), '0.99'); // floored, never rounded up
assert.equal(formatCredits(0), '0');
assert.equal(creditsLabel(1000), '1 credit');
assert.equal(creditsLabel(250), '0.25 credits');
assert.equal(spokenDialogueCount([{ speaker: 'A', text: 'hi' }, { speaker: 'A', text: 'x', type: 'action' }, { speaker: '', text: 'y' }, { speaker: 'B', text: 'z', spoken: false }]), 1);
assert.equal(parseProgressPercent(0, 0), 0);
assert.ok(parseProgressPercent(0, 10 * 60_000) <= 95);
assert.equal(parseProgressStage(60), 'Splitting dialogue into lines');
assert.equal(toE164('(415) 555-0123'), '+14155550123');
assert.equal(toE164('+44 20 7946 0958'), '+442079460958');
assert.equal(toE164('12'), null);
// A line keeps its place in the whole script: the server checks each line's
// analysis by that number and discards it when it points at another line.
const script = [
  { type: 'action', speaker: '', text: 'INT. KITCHEN - NIGHT' },
  { speaker: 'ANNA', text: 'You came back.' },
  { speaker: 'BEN', text: '' },
  { speaker: 'BEN', text: 'I never left.' },
];
assert.deepEqual(spokenDialogue(script).map((l) => [l.lineIndex, l.text]), [[1, 'You came back.'], [3, 'I never left.']]);
assert.equal(sentenceCase('Start Rehearsal'), 'Start rehearsal');
assert.equal(sentenceCase('Record Self-Tape'), 'Record self-tape');
assert.equal(sentenceCase('Self-Tape Studio'), 'Self-tape Studio');
assert.equal(sentenceCase('Browse the Reherza Library'), 'Browse the Reherza library');
assert.equal(sentenceCase('Use 3 & Analyze'), 'Use 3 & analyze');
assert.equal(sentenceCase('Import PDF via AI'), 'Import PDF via AI');
assert.equal(sentenceCase('Continue with Google'), 'Continue with Google');
assert.equal(sentenceCase('Sign In'), 'Sign in');
console.log('format helpers ok');

assert.equal(billingPeriodLabel('month', '1'), 'per month');
assert.equal(billingPeriodLabel('month', '3'), 'every 3 months');
assert.equal(billingPeriodLabel('empty', null), undefined);
// Money may have moved: an unsettled purchase never reads as a failure.
for (const s of ['failed', 'verified', 'linked', 'verification_delayed']) {
  assert.equal(purchaseMessage(s, 'credits')?.title, 'Payment received');
  assert.equal(purchaseMessage(s, 'credits')?.variant, undefined);
}
assert.equal(purchaseMessage('cancelled', 'credits'), null);
assert.equal(purchaseMessage('entitled', 'subscription')?.title, "You're subscribed");
