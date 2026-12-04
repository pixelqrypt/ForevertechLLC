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
}

export type AspectChoice = 'vertical' | 'landscape' | 'square';

export const ASPECTS: Record<AspectChoice, { label: string; width: number; height: number }> = {
  vertical: { label: '9:16 · Shorts / Reels / TikTok', width: 1080, height: 1920 },
  landscape: { label: '16:9 · YouTube', width: 1920, height: 1080 },
  square: { label: '1:1 · feed', width: 1080, height: 1080 },
};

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
