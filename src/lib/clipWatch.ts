// The rules playOnce (lib/audio.ts) uses to read a player's status updates,
// kept pure so `node dev/check-studio.ts` can exercise them. A clip only
// counts as spoken if it was heard playing and then finished.

export interface ClipStatus { playing?: boolean; didJustFinish?: boolean; error?: unknown; isBuffering?: boolean }

export type ClipAction =
  | { kind: 'started' }          // first moment of real playback
  | { kind: 'playing' }          // still playing: clear any pending stall verdict
  | { kind: 'end'; end: 'ended' | 'error' | 'retry' }
  | { kind: 'arm-stall' }        // stopped short after starting: decide shortly
  | { kind: 'none' };

/** What a status update means, given whether playback was already seen. */
export function readClipStatus(seenPlaying: boolean, stallArmed: boolean, st: ClipStatus): ClipAction {
  // An error or a "finished" before any sound is a failed attempt, not a line spoken.
  if (st.error) return { kind: 'end', end: seenPlaying ? 'error' : 'retry' };
  if (st.didJustFinish) return { kind: 'end', end: seenPlaying ? 'ended' : 'retry' };
  if (st.playing) return seenPlaying ? { kind: 'playing' } : { kind: 'started' };
  if (seenPlaying && !st.isBuffering && !stallArmed) return { kind: 'arm-stall' };
  return { kind: 'none' };
}

/** The stall verdict: one resume while the app is in front, then 'interrupted'. */
export function stallVerdict(alreadyResumed: boolean, appActive: boolean): 'resume' | 'interrupted' {
  return !alreadyResumed && appActive ? 'resume' : 'interrupted';
}
