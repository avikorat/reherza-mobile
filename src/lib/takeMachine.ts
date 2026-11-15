// The Studio's take as an explicit state machine. Every change goes through
// `reduceTake`, which returns null for a transition that isn't allowed from
// the current state, so a double tap, a late playback callback or a stale
// timer is ignored instead of skipping, repeating or reordering a line.
// No React Native imports: `node dev/check-studio.ts` exercises it.

export type TakeState =
  | 'ready'         // camera up, waiting to count in
  | 'countdown'
  | 'user-line'     // recording, the actor's line
  | 'partner-line'  // recording, the AI partner's line playing
  | 'paused'
  | 'completing'    // stop requested, the camera is finalizing the file
  | 'completed'
  | 'error';

export interface Take {
  state: TakeState;
  /** Index into the scene's lines of the active line. */
  line: number;
}

export type TakeEvent =
  | { type: 'COUNT_IN' }
  /** The count-in finished and the recorder is rolling, from line `line`. */
  | { type: 'ROLL'; line: number; mine: boolean }
  /** Move from line `from` to `to`; `mine` is null past the last line. */
  | { type: 'ADVANCE'; from: number; to: number; mine: boolean | null }
  /** From Paused only (the partner's audio failed and the actor chose to
   *  move on): the same guards as ADVANCE. */
  | { type: 'SKIP'; from: number; to: number; mine: boolean | null }
  | { type: 'PAUSE' }
  | { type: 'RESUME'; mine: boolean }
  | { type: 'FINISH' }
  | { type: 'FINALIZED' }
  | { type: 'FAIL' }
  /** Back to ready for a new take (try again, flip & restart). */
  | { type: 'RESET'; line: number };

export const initialTake = (line = 0): Take => ({ state: 'ready', line });

const running = (s: TakeState) => s === 'user-line' || s === 'partner-line';
const lineState = (mine: boolean): TakeState => (mine ? 'user-line' : 'partner-line');

export function reduceTake(t: Take, e: TakeEvent): Take | null {
  switch (e.type) {
    case 'COUNT_IN':
      return t.state === 'ready' ? { ...t, state: 'countdown' } : null;
    case 'ROLL':
      return t.state === 'countdown' ? { state: lineState(e.mine), line: e.line } : null;
    case 'ADVANCE':
      // Only from the line that is actually active: a second tap or a late
      // "clip ended" for a line already left is not an advance.
      if (!running(t.state) || e.from !== t.line || e.to !== t.line + 1) return null;
      return e.mine === null ? { state: 'completing', line: t.line } : { state: lineState(e.mine), line: e.to };
    case 'SKIP':
      if (t.state !== 'paused' || e.from !== t.line || e.to !== t.line + 1) return null;
      return e.mine === null ? { state: 'completing', line: t.line } : { state: lineState(e.mine), line: e.to };
    case 'PAUSE':
      return running(t.state) ? { ...t, state: 'paused' } : null;
    case 'RESUME':
      // The line is kept: resuming replays the partner's line or listens
      // again for the actor's, never moves on.
      return t.state === 'paused' ? { ...t, state: lineState(e.mine) } : null;
    case 'FINISH':
      return running(t.state) || t.state === 'paused' ? { ...t, state: 'completing' } : null;
    case 'FINALIZED':
      return t.state === 'completing' ? { ...t, state: 'completed' } : null;
    case 'FAIL':
      return t.state === 'completed' || t.state === 'error' ? null : { ...t, state: 'error' };
    case 'RESET':
      return t.state === 'completed' ? null : { state: 'ready', line: e.line };
  }
}

/** What the control bar offers in each state. */
export function takeControls(s: TakeState) {
  return {
    flip: s === 'ready' || running(s) || s === 'paused',
    pause: running(s),
    resume: s === 'paused',
    stop: running(s) || s === 'paused',
    next: s === 'user-line',
  };
}
