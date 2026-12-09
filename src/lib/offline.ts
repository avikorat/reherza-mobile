import { useEffect, useState } from 'react';
import * as FileSystem from 'expo-file-system/legacy';
import * as Network from 'expo-network';
import { ApiError } from '../api/client';
import { cacheClip, clipKey } from './audio';
import type { ParsedLine } from '../types';

// What the app keeps on the phone for one signed-in user, so their scenes
// still run with no connection:
//   offline/<user>/cache/*.json   the last server copy of their scripts and voices
//   offline/<user>/clips/*        the partner's voiced lines, by content
//   offline/<user>/recordings/    their own takes and runs (lib/recordings)
// Kept in Documents, not Caches: the OS may empty Caches, and these are what
// an offline rehearsal plays. Each user has their own folder, so a second
// account on the same phone never sees the first one's scripts.

let userId: string | null = null;
export const setOfflineUser = (id: string | null) => { userId = id; };
export const currentOfflineUser = () => userId;
const root = `${FileSystem.documentDirectory}offline/`;
export const userDir = () => (userId ? `${root}${encodeURIComponent(userId)}/` : null);

async function ensureDir(dir: string) {
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true }).catch(() => {});
}

// ── Server copies ────────────────────────────────────────────────────────
const cacheFile = (name: string) => { const d = userDir(); return d ? `${d}cache/${encodeURIComponent(name)}.json` : null; };

export async function readCache<T>(name: string): Promise<T | null> {
  const f = cacheFile(name);
  if (!f) return null;
  try { return JSON.parse(await FileSystem.readAsStringAsync(f)) as T; } catch { return null; }
}

export async function writeCache(name: string, value: unknown): Promise<void> {
  const f = cacheFile(name);
  if (!f) return;
  await ensureDir(f.slice(0, f.lastIndexOf('/') + 1));
  // Written beside, then moved over: a write cut short never leaves half a file.
  await FileSystem.writeAsStringAsync(`${f}.tmp`, JSON.stringify(value));
  await FileSystem.moveAsync({ from: `${f}.tmp`, to: f });
}

/** A read that falls back to the last copy saved on the phone when the server
 *  can't be reached (and only then: a 404 or 401 still throws). */
export async function cached<T>(name: string, load: () => Promise<T>): Promise<T> {
  try {
    const value = await load();
    writeCache(name, value).catch(() => {});
    return value;
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) {
      const saved = await readCache<T>(name);
      if (saved !== null) return saved;
    }
    throw e;
  }
}

// ── Partner audio ────────────────────────────────────────────────────────
// Named by what was voiced (voice, words and how they're delivered), so an
// edited line or a new voice never replays the old file, and the Rehearsal
// Room and Self-Tape share one copy.
export const clipIdOf = (line: ParsedLine, voiceId: string) =>
  clipKey([voiceId, line.text, line.emotion ?? '', line.intensity ?? '', line.action ?? '', line.deliveryNote ?? '', (line.audioTags ?? []).join(',')].join('|'));

const clipsDir = () => { const d = userDir(); return d ? `${d}clips/` : null; };

/** Every partner clip saved for this user: clip id → file uri. */
export async function localClips(): Promise<Map<string, string>> {
  const dir = clipsDir();
  const out = new Map<string, string>();
  if (!dir) return out;
  const names = await FileSystem.readDirectoryAsync(dir).catch(() => [] as string[]);
  for (const n of names) out.set(n.split('.')[0], dir + n);
  return out;
}

/** Save a voiced line; returns its file uri. */
export async function saveClip(id: string, audioBase64: string, mimeType?: string): Promise<string> {
  const dir = clipsDir();
  if (!dir) return cacheClip(id, audioBase64, mimeType);
  await ensureDir(dir);
  return cacheClip(id, audioBase64, mimeType, dir);
}

/** Drop the clips no current script needs (deleted scripts, edited lines). */
export async function pruneClips(keep: Set<string>): Promise<void> {
  for (const [id, uri] of await localClips()) {
    if (!keep.has(id)) await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }
}

export const mimeOfFile = (uri: string) => {
  const ext = uri.split('.').pop()?.toLowerCase();
  return ext === 'wav' ? 'audio/wav' : ext === 'm4a' ? 'audio/mp4' : ext === 'ogg' ? 'audio/ogg' : 'audio/mpeg';
};

/** Removes everything this app kept on the phone for a user (account deletion). */
export async function deleteUserData(id: string): Promise<void> {
  await FileSystem.deleteAsync(`${root}${encodeURIComponent(id)}/`, { idempotent: true }).catch(() => {});
}

// ── Connection ───────────────────────────────────────────────────────────
// Offline only when the phone has no network at all. Not `isInternetReachable`:
// Android reports false until its own internet check passes, which lags after
// launch, resume and network switches, and never passes on some VPNs and
// office Wi-Fi, so working connections read as offline.
const offlineState = (s: Network.NetworkState) => s.isConnected === false;

/** True when the phone says it has no network. Unknown counts as online. */
export async function isOffline(): Promise<boolean> {
  try { return offlineState(await Network.getNetworkStateAsync()); } catch { return false; }
}

// Not expo-network's useNetworkState: its first one-off read (which on iOS can
// time out after 5 s and come back "not connected") may land after the live
// listener's answer and overwrite it, leaving "offline" stuck until the
// network next changes. Here the listener always wins.
export function useOffline(): boolean {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    let heard = false;
    const sub = Network.addNetworkStateListener((s) => { heard = true; setOffline(offlineState(s)); });
    Network.getNetworkStateAsync().then((s) => { if (!heard) setOffline(offlineState(s)); }).catch(() => {});
    return () => sub.remove();
  }, []);
  return offline;
}
