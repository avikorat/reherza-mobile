// What a TTS payload really is, read from its bytes rather than its declared
// MIME type — and a repair for the one WAV defect that browsers forgive and
// native players don't. Pure (no React Native imports), so
// `node dev/check-studio.ts` exercises it.
//
// Browsers play a WAV whose header still carries the placeholder sizes a
// streaming encoder writes before it knows the length (0 or 0xFFFFFFFF);
// Android's ExoPlayer and iOS's AVPlayer read those sizes literally and play
// nothing (or stop at once). The same server payload then plays on the web
// and is silent in the app.

export type Container = 'wav' | 'mp3' | 'ogg' | 'm4a' | 'flac' | 'webm' | 'unknown';

export interface WavInfo {
  /** 1 PCM, 3 IEEE float, 6 A-law, 7 µ-law, 0xFFFE extensible. */
  format: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  riffSize: number;
  dataOffset: number;
  dataSize: number;
}

export interface AudioInspection {
  container: Container;
  bytes: number;
  wav?: WavInfo;
  /** Set when the WAV header was repaired: the payload to write instead. */
  fixedBase64?: string;
  /** What was repaired, for the log. */
  fixes: string[];
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_INDEX = new Map([...B64].map((c, i) => [c, i]));

/** Decoded size of a base64 payload. */
export const base64Bytes = (b64: string) => Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);

/** Decode a base64 string (a prefix is fine as long as it's a multiple of 4 chars). */
export function decodeBase64(b64: string): Uint8Array {
  const clean = b64.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  const at = (i: number) => B64_INDEX.get(clean[i]) ?? 0;
  for (let i = 0; i < clean.length; i += 4) {
    const v = (at(i) << 18) | (at(i + 1) << 12) | (at(i + 2) << 6) | at(i + 3);
    if (o < out.length) out[o++] = (v >> 16) & 255;
    if (o < out.length && i + 2 < clean.length) out[o++] = (v >> 8) & 255;
    if (o < out.length && i + 3 < clean.length) out[o++] = v & 255;
  }
  return out;
}

export function encodeBase64(bytes: Uint8Array): string {
  // Built in chunks and joined once: a minute of 16 kHz WAV is ~2 MB.
  const parts: string[] = [];
  for (let start = 0; start < bytes.length; start += 12288) {
    let s = '';
    for (let i = start, end = Math.min(bytes.length, start + 12288); i < end; i += 3) {
      const v = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
      s += B64[(v >> 18) & 63] + B64[(v >> 12) & 63] + (i + 1 < bytes.length ? B64[(v >> 6) & 63] : '=') + (i + 2 < bytes.length ? B64[v & 63] : '=');
    }
    parts.push(s);
  }
  return parts.join('');
}

/** 16-bit mono PCM WAV from float samples (-1…1), in order. */
export function wavFromPcm(chunks: Float32Array[], sampleRate: number): Uint8Array {
  const n = chunks.reduce((t, c) => t + c.length, 0);
  const out = new Uint8Array(44 + n * 2);
  const v = new DataView(out.buffer);
  const tag = (at: number, s: string) => { for (let i = 0; i < 4; i++) out[at + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); tag(8, 'WAVE');
  tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, n * 2, true);
  let at = 44;
  for (const c of chunks) for (let i = 0; i < c.length; i++, at += 2) v.setInt16(at, Math.round(Math.max(-1, Math.min(1, c[i])) * 0x7fff), true);
  return out;
}

const ascii = (b: Uint8Array, at: number, len: number) => String.fromCharCode(...b.subarray(at, at + len));
const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number) => (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;
const put32 = (b: Uint8Array, at: number, v: number) => { b[at] = v & 255; b[at + 1] = (v >>> 8) & 255; b[at + 2] = (v >>> 16) & 255; b[at + 3] = (v >>> 24) & 255; };

/** The container, from its magic bytes. */
export function sniffContainer(h: Uint8Array): Container {
  if (h.length >= 12 && ascii(h, 0, 4) === 'RIFF' && ascii(h, 8, 4) === 'WAVE') return 'wav';
  if (h.length >= 3 && ascii(h, 0, 3) === 'ID3') return 'mp3';
  if (h.length >= 2 && h[0] === 0xff && (h[1] & 0xe0) === 0xe0) return 'mp3'; // MPEG frame sync
  if (h.length >= 4 && ascii(h, 0, 4) === 'OggS') return 'ogg';
  if (h.length >= 4 && ascii(h, 0, 4) === 'fLaC') return 'flac';
  if (h.length >= 8 && ascii(h, 4, 4) === 'ftyp') return 'm4a';
  if (h.length >= 4 && h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3) return 'webm';
  return 'unknown';
}

/** The fmt and data chunks of a WAV header, if they're within `h`. */
export function parseWav(h: Uint8Array): WavInfo | null {
  if (sniffContainer(h) !== 'wav') return null;
  let fmt: Pick<WavInfo, 'format' | 'channels' | 'sampleRate' | 'bitsPerSample'> | null = null;
  for (let at = 12; at + 8 <= h.length;) {
    const id = ascii(h, at, 4);
    const size = u32(h, at + 4);
    if (id === 'fmt ' && at + 24 <= h.length) {
      fmt = { format: u16(h, at + 8), channels: u16(h, at + 10), sampleRate: u32(h, at + 12), bitsPerSample: u16(h, at + 22) };
    }
    if (id === 'data') return fmt ? { ...fmt, riffSize: u32(h, 4), dataOffset: at + 8, dataSize: size } : null;
    if (size === 0xffffffff) return null; // an unbounded chunk before data: can't walk further
    at += 8 + size + (size & 1);
  }
  return null;
}

// Enough of the payload to hold any real WAV header (fmt, LIST, fact … data).
const HEADER_CHARS = 5464; // 4098 bytes: a multiple of 4 chars and of 3 bytes

/** Inspect a base64 TTS payload; repairs a WAV header whose sizes are wrong. */
export function inspectAudio(b64: string): AudioInspection {
  const bytes = base64Bytes(b64);
  const headChars = Math.min(b64.length - (b64.length % 4), HEADER_CHARS);
  const head = decodeBase64(b64.slice(0, headChars));
  const container = sniffContainer(head);
  const out: AudioInspection = { container, bytes, fixes: [] };
  if (container !== 'wav') return out;
  const wav = parseWav(head);
  if (!wav) { out.fixes.push('unreadable-header'); return out; }
  out.wav = wav;
  const actualData = bytes - wav.dataOffset;
  const fixed = head.slice();
  if (wav.riffSize !== bytes - 8) { put32(fixed, 4, bytes - 8); out.fixes.push(`riff-size ${wav.riffSize}→${bytes - 8}`); }
  // Placeholder (0 / 0xFFFFFFFF) or longer than what arrived: use what arrived,
  // whole frames only. A smaller size is legitimate (chunks after the data).
  if (wav.dataSize === 0 || wav.dataSize > actualData) {
    const frame = Math.max(1, (wav.channels * wav.bitsPerSample) / 8);
    const size = actualData - (actualData % frame);
    put32(fixed, wav.dataOffset - 4, size);
    out.fixes.push(`data-size ${wav.dataSize}→${size}`);
  }
  if (out.fixes.length) {
    // Only the header block is re-encoded; it ends on a 3-byte boundary, so
    // the rest of the base64 string is appended untouched.
    out.fixedBase64 = encodeBase64(fixed) + b64.slice(headChars);
  }
  return out;
}
