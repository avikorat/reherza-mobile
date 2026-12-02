import * as FileSystem from 'expo-file-system/legacy';
import { SelfTapes, Storage } from '../api';
import { putFile } from './audio';
import { userDir } from './offline';

// Every self-tape and rehearsal run is kept on the phone, online or not, so
// the actor can always play it back here. One folder per recording: its files
// plus meta.json, written last (a folder without one is a save that never
// finished and is not listed). Paths are stored relative to the folder: on
// iOS the app's container path changes between installs and updates.

export interface DeviceClip {
  lineIndex: number;
  speaker: string;
  role: 'user' | 'ai';
  text: string;
  file: string;
  mimeType: string;
}

export interface DeviceRecording {
  id: string;
  kind: 'rehearsal' | 'selftape';
  projectId?: string;
  title: string;
  createdAt: string;
  durationSeconds: number;
  bytes: number;
  /** Rehearsal: the performed lines, in order. */
  clips?: DeviceClip[];
  /** Self-tape: the video file. */
  file?: string;
  mimeType?: string;
  /** Rehearsal saved to the account too: its results there. */
  sessionId?: string;
  /** Self-tape saved to the account too. */
  uploaded?: boolean;
  /** Recorded with no connection, so never analysed. */
  offline?: boolean;
}

const recDir = () => { const d = userDir(); return d ? `${d}recordings/` : null; };
export const fileUri = (rec: DeviceRecording, file: string) => `${recDir()}${rec.id}/${file}`;
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const extOf = (uri: string, fallback: string) => uri.match(/\.([a-z0-9]{2,4})$/i)?.[1]?.toLowerCase() ?? fallback;
const sizeOf = async (uri: string) => { const i = await FileSystem.getInfoAsync(uri); return i.exists ? i.size ?? 0 : 0; };

async function write(rec: DeviceRecording): Promise<void> {
  const f = `${recDir()}${rec.id}/meta.json`;
  await FileSystem.writeAsStringAsync(`${f}.tmp`, JSON.stringify(rec));
  await FileSystem.moveAsync({ from: `${f}.tmp`, to: f });
}

export interface ClipInput { lineIndex: number; speaker: string; role: 'user' | 'ai'; text: string; uri: string; mimeType: string }

/** Keep a rehearsal run. Your lines are moved in (they are temp files); the
 *  partner's are copied (the scene keeps its own). Null if nothing was kept. */
export async function saveRehearsal(
  meta: Pick<DeviceRecording, 'projectId' | 'title' | 'durationSeconds' | 'sessionId' | 'offline'>,
  input: ClipInput[]
): Promise<DeviceRecording | null> {
  const base = recDir();
  // A run with none of your lines recorded (mic off, nothing said) isn't kept.
  if (!base || !input.some((c) => c.role === 'user')) return null;
  const id = newId();
  const dir = `${base}${id}/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  const clips: DeviceClip[] = [];
  let bytes = 0;
  for (const [n, c] of input.entries()) {
    const file = `${n}-${c.role}.${extOf(c.uri, 'm4a')}`;
    try {
      await (c.role === 'user' ? FileSystem.moveAsync : FileSystem.copyAsync)({ from: c.uri, to: dir + file });
      bytes += await sizeOf(dir + file);
      clips.push({ lineIndex: c.lineIndex, speaker: c.speaker, role: c.role, text: c.text, file, mimeType: c.mimeType });
    } catch { /* one missing clip doesn't lose the run */ }
  }
  if (!clips.length) { await FileSystem.deleteAsync(dir, { idempotent: true }).catch(() => {}); return null; }
  const rec: DeviceRecording = { id, kind: 'rehearsal', createdAt: new Date().toISOString(), bytes, clips, ...meta };
  await write(rec);
  return rec;
}

/** Keep a self-tape: the camera's file is moved in. */
export async function saveTake(t: { projectId?: string; title: string; uri: string; durationMs: number; mimeType: string }): Promise<DeviceRecording | null> {
  const base = recDir();
  if (!base) return null;
  const id = newId();
  const dir = `${base}${id}/`;
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  const file = `take.${extOf(t.uri, 'mp4')}`;
  await FileSystem.moveAsync({ from: t.uri, to: dir + file });
  const rec: DeviceRecording = {
    id, kind: 'selftape', projectId: t.projectId, title: t.title, createdAt: new Date().toISOString(),
    durationSeconds: Math.round(t.durationMs / 1000), bytes: await sizeOf(dir + file), file, mimeType: t.mimeType,
  };
  await write(rec);
  return rec;
}

/** Newest first. */
export async function listRecordings(): Promise<DeviceRecording[]> {
  const base = recDir();
  if (!base) return [];
  const ids = await FileSystem.readDirectoryAsync(base).catch(() => [] as string[]);
  const recs = await Promise.all(
    ids.map((id) => FileSystem.readAsStringAsync(`${base}${id}/meta.json`).then((s) => JSON.parse(s) as DeviceRecording).catch(() => null))
  );
  return recs.filter((r): r is DeviceRecording => !!r).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getRecording(id: string): Promise<DeviceRecording | null> {
  const base = recDir();
  if (!base) return null;
  return FileSystem.readAsStringAsync(`${base}${id}/meta.json`).then((s) => JSON.parse(s) as DeviceRecording).catch(() => null);
}

export async function updateRecording(rec: DeviceRecording, patch: Partial<DeviceRecording>): Promise<DeviceRecording> {
  const next = { ...rec, ...patch };
  await write(next);
  return next;
}

export async function deleteRecording(rec: DeviceRecording): Promise<void> {
  await FileSystem.deleteAsync(`${recDir()}${rec.id}/`, { idempotent: true });
}

/** Upload a self-tape to the account:
 *  POST /storage/uploads/request-url → PUT the bytes → POST /projects/:id/selftapes. */
export async function uploadTake(t: { projectId: string; uri: string; mimeType: string; durationMs: number }): Promise<void> {
  const info = await FileSystem.getInfoAsync(t.uri);
  const size = info.exists ? info.size ?? 0 : 0;
  const name = `reherza-take-${Date.now()}.${extOf(t.uri, 'mp4')}`;
  const { uploadURL, objectPath } = await Storage.requestUploadUrl(name, size, t.mimeType);
  if (!(await putFile(uploadURL, t.uri, t.mimeType))) throw new Error('Upload failed');
  await SelfTapes.create(t.projectId, { objectPath, mimeType: t.mimeType, durationMs: Math.max(1000, t.durationMs), watermarkBurnedIn: false });
}
