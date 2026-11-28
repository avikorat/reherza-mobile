import { requireOptionalNativeModule } from 'expo';

export type SttEngine = 'vosk' | 'whisper';

export interface SttText { line: number; segment?: number; text?: string; final?: boolean; latencyMs?: number; error?: string }

interface SttNative {
  unzip(zipPath: string, dest: string): Promise<void>;
  loadVosk(path: string): Promise<void>;
  /** `language`: ISO code ("en", "fr"…), or "" to detect it from the speech. */
  loadWhisper(encoder: string, decoder: string, tokens: string, language: string): Promise<void>;
  loadVad(path: string): Promise<void>;
  /** Start line `line`. Vosk is limited to `grammar` (a JSON array of phrases) when given. */
  begin(line: number, engine: SttEngine, grammar: string | null): void;
  /** 16 kHz mono frames, -1…1. Returns the latest speech probability (0…1), or -1 without a VAD. */
  feed(samples: Float32Array): number;
  end(): void;
  release(): Promise<void>;
  addListener(event: 'onText', listener: (e: SttText) => void): { remove(): void };
}

/** Android and iOS (modules/stt); null on web or in a build without it. */
export default requireOptionalNativeModule<SttNative>('ReherzaStt');
