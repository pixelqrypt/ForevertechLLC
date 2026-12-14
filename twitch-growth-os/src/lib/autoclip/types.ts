/**
 * Shared vocabulary for the in-browser autoclipper.
 *
 * AutoClip (MIT, https://github.com/zhouxiaoka/autoclip) is a Python/Tauri
 * desktop app built on FFmpeg. Its pipeline — find moments, cut, reframe, burn
 * captions, export vertical clips — is implemented here on top of ffmpeg.wasm so
 * the same thing runs in this browser without a server or an install.
 */

export interface Cue {
  startMs: number;
  endMs: number;
  text: string;
  /**
   * The user's own translation of `text`. When set, it burns under the spoken
   * line in smaller text. It is never generated: only words the user pasted.
   */
  translation?: string;
}

export type AspectChoice = 'vertical' | 'landscape' | 'square';

export const ASPECTS: Record<AspectChoice, { label: string; width: number; height: number }> = {
  vertical: { label: '9:16 · Shorts / Reels / TikTok', width: 1080, height: 1920 },
  landscape: { label: '16:9 · YouTube', width: 1920, height: 1080 },
  square: { label: '1:1 · feed', width: 1080, height: 1080 },
};

/** What a render drew into the picture. False means it is not in the file. */
export interface BurnedInfo {
  captions: boolean;
  title: boolean;
  brand: boolean;
  logo: boolean;
}

export interface AutoClipCandidate {
  id: string;
  startMs: number;
  endMs: number;
  /** 0–100, strength relative to the rest of the recording. */
  score: number;
  /** Plain-language reason, shown next to the clip so nothing is magic. */
  reason: string;
}

export interface AutoClipJob extends AutoClipCandidate {
  /** Caption copy from the transcript, or '' when there is no transcript. */
  caption: string;
  /** Short title for the post. */
  title: string;
}

/**
 * The one clip length every destination takes.
 *
 * A clip longer than this is refused for Instagram before it posts: Meta
 * processes the upload first, and the relay can only wait about a minute.
 * Keeping every clip at or under this number means one cut works everywhere.
 */
export const ALL_PLATFORM_MAX_SECONDS = 60;

/** Settings the fields and presets may use: 5 seconds up to the shared cap. */
export function clampMaxSeconds(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_AUTOCLIP_SETTINGS.maxSeconds;
  return Math.max(5, Math.min(ALL_PLATFORM_MAX_SECONDS, Math.round(value)));
}

export interface AutoClipSettings {
  count: number;
  minSeconds: number;
  maxSeconds: number;
  aspect: AspectChoice;
  burnCaptions: boolean;
}

export const DEFAULT_AUTOCLIP_SETTINGS: AutoClipSettings = {
  count: 3,
  minSeconds: 15,
  maxSeconds: 45,
  aspect: 'vertical',
  burnCaptions: true,
};

/**
 * One click sets the canvas and the clip length a platform accepts.
 *
 * Every clipper worth copying (clipcutter, auto-video-editor, Prompt2Clip's
 * roadmap) organises its output around platform presets rather than raw pixel
 * sizes, because "9:16, up to 60 seconds" is the thing a creator actually knows.
 */
export interface ExportPreset {
  id: string;
  label: string;
  note: string;
  aspect: AspectChoice;
  minSeconds: number;
  maxSeconds: number;
}

/**
 * The shortest clip the app cuts. Instagram Reels and Facebook refuse anything
 * under 3 seconds, and one cut goes to every chosen destination, so no clip is
 * made shorter than that.
 */
export const MIN_CLIP_SECONDS = 3;

export const EXPORT_PRESETS: ExportPreset[] = [
  {
    // One 9:16 preset for every destination, so a single cut is never remade.
    id: 'everywhere',
    label: 'Everywhere',
    note: '9:16 · 15–60 s — YouTube Shorts, Instagram Reels, Facebook, TikTok and X',
    aspect: 'vertical',
    minSeconds: 15,
    maxSeconds: ALL_PLATFORM_MAX_SECONDS,
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    note: '9:16 · 13–60 s — TikTok',
    aspect: 'vertical',
    minSeconds: 13,
    maxSeconds: ALL_PLATFORM_MAX_SECONDS,
  },
  {
    id: 'youtube',
    label: 'YouTube',
    note: '16:9 · 30–60 s — a full-width YouTube clip',
    aspect: 'landscape',
    minSeconds: 30,
    maxSeconds: ALL_PLATFORM_MAX_SECONDS,
  },
  {
    id: 'square',
    label: 'Square',
    note: '1:1 · 15–60 s — feed posts',
    aspect: 'square',
    minSeconds: 15,
    maxSeconds: ALL_PLATFORM_MAX_SECONDS,
  },
];

/** Apply a preset without touching the clip count or the caption setting. */
export function applyExportPreset(
  settings: AutoClipSettings,
  preset: ExportPreset,
): AutoClipSettings {
  return {
    ...settings,
    aspect: preset.aspect,
    minSeconds: Math.min(preset.minSeconds, ALL_PLATFORM_MAX_SECONDS - 5),
    maxSeconds: clampMaxSeconds(preset.maxSeconds),
  };
}

/** Which preset the current settings match exactly, if any. */
export function matchExportPreset(settings: AutoClipSettings): ExportPreset | null {
  return (
    EXPORT_PRESETS.find(
      (preset) =>
        preset.aspect === settings.aspect &&
        preset.minSeconds === settings.minSeconds &&
        preset.maxSeconds === settings.maxSeconds,
    ) ?? null
  );
}
