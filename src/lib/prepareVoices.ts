// The web's voice-preparation loop (its vA), pure so `node dev/check-studio.ts`
// can drive it with a fake server. Callers pass the real /tts/pregenerate.
//
// It calls pregenerate until the server says the whole batch is ready, so
// every /tts that follows is a cache hit. Asking /tts for lines the server is
// still generating makes duplicate provider calls in parallel, which the
// provider rejects: the "lines couldn't be generated" failures the phone saw
// and the web didn't.
//   - preparation_in_progress → ask again (waits 750 ms when progress stalls)
//   - preparation_busy → up to 3 retries, 4 s apart. It means the server is
//     preparing as many scenes as it allows at once (for all users), and asks
//     to "give it a few seconds", so a busy first round is retried too.
//   - any other refusal → thrown with the server's code and wording

export interface PrepareRound {
  ready?: boolean;
  total?: number;
  generated?: number;
  cached?: number;
  code?: string;
  error?: string;
}

export interface PrepareDeps {
  wait: (ms: number) => Promise<void>;
  /** The server's error code on a thrown request error, if any. */
  codeOf: (e: unknown) => string | undefined;
  /** Build the error to throw (the app uses ApiError). */
  fail: (status: number, message: string, body: object) => Error;
}

export async function prepareVoices<R extends PrepareRound>(
  pregenerate: () => Promise<R>,
  deps: PrepareDeps,
  onProgress?: (p: { ready: number; total: number }) => void,
  maxRounds = 60
): Promise<R> {
  let busyLeft = 3;
  let lastReady = -1;
  for (let round = 1; round <= maxRounds; round++) {
    let r: R;
    try {
      r = await pregenerate();
    } catch (e) {
      if (busyLeft > 0 && deps.codeOf(e) === 'preparation_busy') { busyLeft--; round--; await deps.wait(4000); continue; }
      throw e;
    }
    const ready = (r.generated ?? 0) + (r.cached ?? 0);
    onProgress?.({ ready, total: r.total ?? 0 });
    if (r.ready !== false) return r;
    if (r.code !== 'preparation_in_progress') {
      throw deps.fail(r.code === 'insufficient_voice_allowance' ? 402 : 502, r.error || 'Some voices could not be prepared. Please try again.', { ...r, code: r.code ?? 'voice_preparation_failed' });
    }
    if (ready <= lastReady) await deps.wait(750);
    lastReady = ready;
  }
  throw deps.fail(502, 'Preparing the voices is taking longer than expected. Please try again.', { ready: false, code: 'voice_preparation_failed' });
}
