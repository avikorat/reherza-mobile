// Small pure helpers for raw audio (Float32 samples in -1…1) used by the
// audio engine (lib/engine).
// No React Native imports, so `node dev/check-studio.ts` exercises them.

/** Below this a sample counts as silence (≈ -48 dBFS). */
const SILENCE_AMPLITUDE = 0.004;
/** Kept before the first sound, so a soft attack isn't clipped. */
const ATTACK_PAD_S = 0.02;
/** Never skip more than this, whatever the file looks like. */
const MAX_LEAD_S = 1.0;

/**
 * Seconds of silence at the start of a decoded clip, minus a short pad: where
 * playback should begin. ElevenLabs clips open with silence that is a large
 * share of the time before a listener hears anything; skipping it makes the
 * partner start the moment the line does.
 */
export function leadingSilenceSeconds(samples: Float32Array, sampleRate: number): number {
  const limit = Math.min(samples.length, Math.floor(MAX_LEAD_S * sampleRate));
  let i = 0;
  while (i < limit && Math.abs(samples[i]) < SILENCE_AMPLITUDE) i++;
  if (i >= limit) return 0; // all quiet in the first second: don't guess
  return Math.max(0, i / sampleRate - ATTACK_PAD_S);
}

/** Root-mean-square level of a frame in dBFS (-160 for digital silence). */
export function rmsDb(samples: Float32Array, from = 0, to = samples.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += samples[i] * samples[i];
  const n = Math.max(1, to - from);
  const rms = Math.sqrt(sum / n);
  return rms > 0 ? Math.max(-160, 20 * Math.log10(rms)) : -160;
}

/**
 * Groups short capture frames into level readings every `windowMs`: the
 * endpointing rules were tuned on ~50–100 ms readings, while the mic delivers
 * 20 ms frames. Returns a function to feed frames to.
 */
export function levelWindow(windowMs: number, onLevel: (db: number, now: number) => void) {
  let sum = 0;
  let count = 0;
  let started = 0;
  return (samples: Float32Array, sampleRate: number, now: number) => {
    if (!count) started = now;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    count += samples.length;
    if (count >= (windowMs / 1000) * sampleRate || now - started >= windowMs * 2) {
      const rms = Math.sqrt(sum / Math.max(1, count));
      onLevel(rms > 0 ? Math.max(-160, 20 * Math.log10(rms)) : -160, now);
      sum = 0;
      count = 0;
    }
  };
}
