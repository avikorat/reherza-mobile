import { ApiError, Tts, Voices, myCharacters, playableLines } from '../api';
import { buildPrepLines, ttsContext } from './rehearsal';
import { clipIdOf, currentOfflineUser, isOffline, localClips, pruneClips, readCache, saveClip, writeCache } from './offline';
import { diag } from './diag';
import type { PlayableLine, Project, VoiceAssignment } from '../types';

// Keeps every scene on the dashboard ready to rehearse offline: its script,
// its voices, and the partner's voiced lines, saved on the phone. Runs in the
// background whenever the dashboard loads online, and only fetches what's
// missing, so a scene already saved costs one voices request.

export const FALLBACK_VOICE = 'EXAVITQu4vr4xnSDxMaL';

export const voiceFor = (assigns: VoiceAssignment[]) => (speaker: string) =>
  assigns.find((a) => a.speaker === speaker)?.voiceId ?? FALLBACK_VOICE;

let running: Promise<void> | null = null;
let lastRun = 0;
const MIN_GAP_MS = 60_000;

export function syncScenes(projects: Project[]): Promise<void> {
  if (running) return running;
  if (Date.now() - lastRun < MIN_GAP_MS) return Promise.resolve();
  running = run(projects).finally(() => { running = null; lastRun = Date.now(); });
  return running;
}

async function run(projects: Project[]): Promise<void> {
  const user = currentOfflineUser();
  if (!user) return;
  const have = await localClips();
  const keep = new Set<string>();
  // Clips no script needs are pruned only once every script's lines are known.
  let allKnown = true;
  for (const listed of projects) {
    if (currentOfflineUser() !== user) return;
    if (await isOffline()) return;
    if (listed.parseStatus !== 'ready') continue;
    let p = listed;
    let partner: Array<{ index: number; voiceId: string; id: string }>;
    let lines: PlayableLine[];
    let voiceOf: (speaker: string) => string;
    try {
      // The list carries each script's lines, so it also seeds the per-script
      // copy: a script never opened online still opens offline.
      const saved = await readCache<Project>(`project-${listed.id}`);
      if (saved?.updatedAt === listed.updatedAt) p = saved;
      else await writeCache(`project-${listed.id}`, listed);
      if (!myCharacters(p).length) continue;
      voiceOf = voiceFor(await Voices.forProject(p.id));
      lines = playableLines(p);
      partner = lines.flatMap((l, index) => (l.mine ? [] : [{ index, voiceId: voiceOf(l.speaker), id: clipIdOf(l, voiceOf(l.speaker)) }]));
      partner.forEach((x) => keep.add(x.id));
    } catch {
      allKnown = false;
      continue;
    }
    const missing = partner.filter((x) => !have.has(x.id));
    if (!missing.length) continue;
    try {
      // The same requests a rehearsal makes, so these are the same voices it plays.
      const batch = { profile: 'enhanced' as const, sceneTitle: p.title, projectId: p.id, lines: buildPrepLines(lines, (l) => !(l as PlayableLine).mine, voiceOf) };
      if (!(await Tts.preflight(batch)).allowed) continue;
      await Tts.prepare(batch);
      const seq = lines.map((_, i) => i);
      let saved = 0;
      for (const x of missing) {
        if (currentOfflineUser() !== user) return;
        try {
          const res = await Tts.speak({ ...ttsContext(lines, seq, x.index), voiceId: x.voiceId, profile: 'enhanced', sceneTitle: p.title, projectId: p.id });
          if (!res.mock) { have.set(x.id, await saveClip(x.id, res.audioBase64, res.mimeType)); saved++; }
        } catch (e) {
          // Out of credits for this line: it plays as a silent read, as online.
          if (!(e instanceof ApiError && e.status === 402)) throw e;
        }
      }
      diag('offline.scene_saved', { project: p.id, missing: missing.length, saved });
    } catch (e) {
      diag('offline.scene_failed', { project: p.id, status: e instanceof ApiError ? e.status : -1 });
    }
  }
  if (allKnown && currentOfflineUser() === user) await pruneClips(keep);
}
