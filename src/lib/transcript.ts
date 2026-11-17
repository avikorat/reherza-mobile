// One recognition session running through a whole take (as the web's
// self-tape does), sliced per line: each line sees only what was heard after
// it began. Pure, so `node dev/check-studio.ts` exercises it.
//
// The recognizer reports finished segments and one segment in progress. A
// line's baseline is the segment in progress when it began, plus how many of
// that segment's words were already there — so the partner's speech before
// the line is left out even if its segment only finishes later, while the
// actor's words that run on into that same segment are still counted.

export interface TranscriptState { segments: string[]; interim: string }
export interface LineBaseline { seg: number; skip: number }

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean);

export const emptyTranscript = (): TranscriptState => ({ segments: [], interim: '' });

/** Apply a result event: a final one closes the segment in progress. */
export function applyResult(t: TranscriptState, text: string, isFinal: boolean): TranscriptState {
  return isFinal ? { segments: [...t.segments, text.trim()], interim: '' } : { segments: t.segments, interim: text.trim() };
}

/** A recognizer restart starts empty: keep what was in progress. */
export function commitInterim(t: TranscriptState): TranscriptState {
  return t.interim ? { segments: [...t.segments, t.interim], interim: '' } : t;
}

export function baselineOf(t: TranscriptState): LineBaseline {
  return { seg: t.segments.length, skip: words(t.interim).length };
}

/** What has been heard since the line began. */
export function lineText(t: TranscriptState, b: LineBaseline): string {
  const parts = [...t.segments, t.interim].slice(b.seg);
  if (!parts.length) return '';
  parts[0] = words(parts[0]).slice(b.skip).join(' ');
  return parts.filter(Boolean).join(' ');
}
