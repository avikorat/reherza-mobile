// Teleprompter settings and placement — pure, so `node dev/check-studio.ts`
// can exercise them. The overlay is placed by a 0…1 fraction of the free
// space between the status marks and the control bar, so a saved position
// means the same thing on every screen size.

export type CueMode = 'full' | 'cue' | 'hide';
export type OverlayOpacity = 'low' | 'medium' | 'high';
export type ContextLines = 'none' | 'both';

export interface PrompterSettings {
  textScale: number;
  /** 0 = top of the free space, 1 = bottom (just above the controls). */
  position: number;
  opacity: OverlayOpacity;
  context: ContextLines;
  /** Tighter padding, smaller current line, one line of context at most. */
  compact: boolean;
  cueMode: CueMode;
  mirror: boolean;
  captions: boolean;
}

// The bottom of the frame is the default: in a front-camera self-tape the
// face sits in the upper-middle of the screen, so the script stays off it.
export const PROMPTER_DEFAULTS: PrompterSettings = {
  textScale: 1, position: 1, opacity: 'medium', context: 'both', compact: false, cueMode: 'full', mirror: false, captions: true,
};

export const TEXT_SCALES = [0.85, 1, 1.25, 1.5];
export const OVERLAY_ALPHA: Record<OverlayOpacity, number> = { low: 0.3, medium: 0.55, high: 0.8 };

const pick = <T,>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
export const clamp01 = (n: number) => Math.max(0, Math.min(1, n));

/** Saved settings, validated field by field: a bad or old value falls back to its default. */
export function parsePrompter(raw: string | null | undefined): PrompterSettings {
  let o: Record<string, unknown> = {};
  try { const v = raw ? JSON.parse(raw) : null; if (v && typeof v === 'object') o = v; } catch {}
  const d = PROMPTER_DEFAULTS;
  return {
    textScale: pick(o.textScale, TEXT_SCALES, d.textScale),
    position: typeof o.position === 'number' && Number.isFinite(o.position) ? clamp01(o.position) : d.position,
    opacity: pick(o.opacity, ['low', 'medium', 'high'] as const, d.opacity),
    context: pick(o.context, ['none', 'both'] as const, d.context),
    compact: typeof o.compact === 'boolean' ? o.compact : d.compact,
    cueMode: pick(o.cueMode, ['full', 'cue', 'hide'] as const, d.cueMode),
    mirror: typeof o.mirror === 'boolean' ? o.mirror : d.mirror,
    captions: typeof o.captions === 'boolean' ? o.captions : d.captions,
  };
}

/** Top offset in px for a position fraction, keeping the box inside its region. */
export function prompterTop(position: number, regionH: number, boxH: number): number {
  return clamp01(position) * Math.max(0, regionH - boxH);
}

/** The position fraction after dragging the box `dy` px from `startTop`. */
export function positionAfterDrag(startTop: number, dy: number, regionH: number, boxH: number): number {
  const free = regionH - boxH;
  return free > 0 ? clamp01((startTop + dy) / free) : 0;
}

/** How the actor's own line is shown at a cue level. */
export function cueText(text: string, mode: CueMode): string {
  if (mode === 'full') return text;
  if (mode === 'cue') return `${text.trim().split(/\s+/)[0] ?? ''} …`;
  return '• • •';
}
