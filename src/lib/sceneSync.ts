import { myCharacters, playableLines } from '../api';
import { clipIdOf, currentOfflineUser, pruneClips, readCache, writeCache } from './offline';
import type { Project, VoiceAssignment } from '../types';

// Keeps the dashboard's scenes ready to open offline, from what the dashboard
// already loaded. It sends no requests of its own:
//   - Each script is saved on the phone (the list carries its lines).
//   - Partner voices are not downloaded here. Each line is saved on the phone
//     the first time a rehearsal or self-tape plays it online (saveClip), so a
//     scene rehearsed once online runs offline with its voices, and one never
//     rehearsed runs with silent reads. Downloading every scene's voices in
//     the background spent voice credits on scenes never rehearsed, and its
//     hundreds of requests hit the server's limit (600 voice requests per user
//     per 15 minutes), after which the rehearsal's own requests were refused.
//   - Saved voices that no script needs any more (a deleted script, an edited
//     line, a changed voice) are removed.

export const FALLBACK_VOICE = 'EXAVITQu4vr4xnSDxMaL';

export const voiceFor = (assigns: VoiceAssignment[]) => (speaker: string) =>
  assigns.find((a) => a.speaker === speaker)?.voiceId ?? FALLBACK_VOICE;

export async function syncScenes(projects: Project[]): Promise<void> {
  const user = currentOfflineUser();
  if (!user) return;
  const keep = new Set<string>();
  try {
    for (const listed of projects) {
      if (listed.parseStatus !== 'ready') continue;
      const saved = await readCache<Project>(`project-${listed.id}`);
      const p = saved?.updatedAt === listed.updatedAt ? saved : listed;
      if (p === listed) await writeCache(`project-${listed.id}`, listed);
      if (!myCharacters(p).length) continue;
      // The cast as of the scene's last online opening (Voices.forProject is
      // read through the cache). None saved: the scene was never opened, so it
      // has no voices on the phone either.
      const voiceOf = voiceFor((await readCache<VoiceAssignment[]>(`voices-${p.id}`)) ?? []);
      for (const l of playableLines(p)) if (!l.mine) keep.add(clipIdOf(l, voiceOf(l.speaker)));
    }
  } catch {
    return; // pruning on a partial list would delete voices still needed
  }
  if (currentOfflineUser() === user) await pruneClips(keep);
}
