/**
 * Auto-posting finished live clips.
 *
 * The browser is the client, so a clip is sent from this tab right after it is
 * cut, to the destinations set in AutoClip & Publish. YouTube accepts a user
 * upload directly; every other platform goes through this site's own posting
 * service. When no
 * destination is ready this does nothing at all — nothing is queued in the
 * background, so a closed tab sends nothing.
 *
 * Posts are spaced: each clip takes its own time slot, one gap after the one
 * before, and the day has a limit. Platforms count posts per day, and a busy
 * stream makes more clips than they accept at once.
 */
import type { StoredLiveClip } from '@/lib/live/clip-store';
import { readManualCaption, readManualTitle } from '@/lib/publish/manual-caption';
import { readMetaAccount, savedInstagramId } from '@/lib/connections/meta-oauth';
import { tagsFromCaption } from '@/lib/autoclip/plan';
import {
  finishSend,
  markDestinations,
  patchSend,
  rememberPreview,
  sendDestinations,
  startSend,
} from './activity';
import { decide, probeClip, readHistory, recordPost, type BrainDecision } from './brain';
import { learnedGap, learnedSequence, learnSummary, recordLearned } from './learn';
import { filterByRoom, notePost } from './limits';
import {
  addToPool,
  entryFromDecision,
  heldMessage,
  poolStatus,
  removeFromPool,
} from './pool';
import { postClipToRelay, SITE_RELAY_ENDPOINT } from './relay';
import { PLATFORMS } from './platforms';
import {
  clampLimits,
  DEFAULT_GAP_MINUTES,
  DEFAULT_PER_DAY,
  formatSlotTime,
  reserveSlot,
} from './spacing';
import type { ClipMetadata, Privacy, PublishPlatform, PublishResult } from './types';
import { uploadToYouTube } from './youtube';

export const AUTO_PUBLISH_KEY = 'tgos.publish.auto.v1';
export const PUBLISH_RESULTS_KEY = 'tgos.publish.results.v1';
export const YOUTUBE_KEY = 'tgos.youtube.v1';
/** Fired after a send so an open AutoClip & Publish tab refreshes. */
export const PUBLISHED_EVENT = 'tgos:published';

export interface AutoPublishConfig {
  /** Send every finished live clip without asking. */
  enabled: boolean;
  platforms: PublishPlatform[];
  privacy: Privacy;
  relayEndpoint: string;
  relayToken: string;
  /** Minutes between two auto-posts. */
  gapMinutes: number;
  /** Most clips auto-sent in one day. */
  perDay: number;
}

export const DEFAULT_AUTO_PUBLISH: AutoPublishConfig = {
  enabled: false,
  platforms: [],
  privacy: 'public',
  relayEndpoint: SITE_RELAY_ENDPOINT,
  relayToken: '',
  gapMinutes: DEFAULT_GAP_MINUTES,
  perDay: DEFAULT_PER_DAY,
};

const PLATFORM_IDS = new Set<PublishPlatform>(PLATFORMS.map((platform) => platform.id));
const PRIVACY: Privacy[] = ['public', 'unlisted', 'private'];

function readObject(key: string): Record<string, unknown> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function writeObject(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or a full quota: the setting just will not survive a reload.
  }
}

/** Fills every missing field, so an older saved setting can never crash the tab. */
export function normalizeAutoPublish(value: unknown): AutoPublishConfig {
  const stored = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const rawPlatforms = Array.isArray(stored.platforms) ? stored.platforms : [];
  const platforms: PublishPlatform[] = [];
  for (const id of rawPlatforms) {
    if (typeof id !== 'string' || !PLATFORM_IDS.has(id as PublishPlatform)) continue;
    if (platforms.includes(id as PublishPlatform)) continue;
    platforms.push(id as PublishPlatform);
  }
  const limits = clampLimits({
    gapMinutes:
      typeof stored.gapMinutes === 'number' ? stored.gapMinutes : DEFAULT_AUTO_PUBLISH.gapMinutes,
    perDay: typeof stored.perDay === 'number' ? stored.perDay : DEFAULT_AUTO_PUBLISH.perDay,
  });
  return {
    enabled: stored.enabled === true,
    platforms,
    privacy: PRIVACY.includes(stored.privacy as Privacy)
      ? (stored.privacy as Privacy)
      : DEFAULT_AUTO_PUBLISH.privacy,
    relayEndpoint: SITE_RELAY_ENDPOINT,
    relayToken: typeof stored.relayToken === 'string' ? stored.relayToken : '',
    gapMinutes: limits.gapMinutes,
    perDay: limits.perDay,
  };
}

export function readAutoPublish(): AutoPublishConfig {
  return normalizeAutoPublish(readObject(AUTO_PUBLISH_KEY));
}

export function writeAutoPublish(config: AutoPublishConfig): void {
  writeObject(AUTO_PUBLISH_KEY, normalizeAutoPublish(config));
}

export interface ReadyInput {
  youtubeReady: boolean;
  facebookPageId?: string;
  instagramId?: string;
  /** A saved site relay token lets the server's own account post. */
  siteToken?: boolean;
}

/** The destinations this browser can post to right now, in card order. */
export function readyDestinations(input: ReadyInput): PublishPlatform[] {
  const out: PublishPlatform[] = [];
  if (input.youtubeReady) out.push('youtube');
  if (String(input.facebookPageId || '').trim() || input.siteToken) out.push('facebook');
  if (String(input.instagramId || '').trim() || input.siteToken) out.push('instagram');
  return out;
}

/** Reads the saved sign-ins and returns the destinations auto-send can use now. */
export function readyPlatformsFromStorage(): PublishPlatform[] {
  const config = readAutoPublish();
  const meta = readMetaAccount();
  return readyDestinations({
    youtubeReady: Boolean(readYouTubeToken()),
    facebookPageId: meta?.pageId,
    instagramId: savedInstagramId() || meta?.instagramId,
    siteToken: config.relayToken.trim().length > 0,
  });
}

/**
 * Keeps auto-send aimed at the destinations that can really post. An expired
 * sign-in or a disconnected platform is dropped, and if nothing selected is
 * ready any more the ready ones take its place.
 */
export function effectiveAutoConfig(config: AutoPublishConfig): AutoPublishConfig {
  if (!config.enabled) return config;
  const ready = readyPlatformsFromStorage();
  if (ready.length === 0) return config;
  const kept = config.platforms.filter((platform) => ready.includes(platform));
  if (kept.length === config.platforms.length) return config;
  if (kept.length > 0) return { ...config, platforms: kept };
  return { ...config, platforms: ready };
}

/** What has already been sent, keyed by clip id. */
export function readPublishResults(): Record<string, PublishResult[]> {
  const stored = readObject(PUBLISH_RESULTS_KEY);
  const out: Record<string, PublishResult[]> = {};
  for (const [clipId, value] of Object.entries(stored)) {
    if (!Array.isArray(value)) continue;
    const rows = value.filter(
      (row): row is PublishResult =>
        Boolean(row) &&
        typeof row === 'object' &&
        typeof (row as PublishResult).platform === 'string' &&
        typeof (row as PublishResult).ok === 'boolean' &&
        typeof (row as PublishResult).message === 'string',
    );
    if (rows.length > 0) out[clipId] = rows;
  }
  return out;
}

export function recordPublishResults(clipId: string, results: PublishResult[]): void {
  if (results.length === 0) return;
  const all = readPublishResults();
  all[clipId] = results;
  writeObject(PUBLISH_RESULTS_KEY, all);
}

/**
 * Whether saved YouTube credentials still hold a token that can upload.
 * A token lasts about an hour, so an expired one must read as "not connected"
 * instead of producing a failed upload.
 */
export function youtubeTokenReady(
  credentials: { accessToken?: string | null; expiresAt?: number } | null,
): boolean {
  const token = credentials?.accessToken?.trim();
  if (!token) return false;
  const expiresAt = credentials?.expiresAt ?? 0;
  return !(expiresAt > 0 && expiresAt < Date.now() + 60_000);
}

/** The Google token the app already stores after the YouTube sign-in. */
export function readYouTubeToken(): string | null {
  const stored = readObject(YOUTUBE_KEY);
  const token = typeof stored.accessToken === 'string' ? stored.accessToken.trim() : '';
  if (!token) return null;
  const expiresAt = typeof stored.expiresAt === 'number' ? stored.expiresAt : 0;
  // A minute of slack, so an upload does not start with a token about to die.
  if (expiresAt > 0 && expiresAt < Date.now() + 60_000) return null;
  return token;
}

export function liveClipMetadata(
  clip: StoredLiveClip,
  channel: string,
  privacy: Privacy,
  /** Pass `manual: false` to read only the automatic title and post text. */
  options: { manual?: boolean } = {},
): ClipMetadata {
  const when = new Date(clip.createdAt).toLocaleString();
  const handle = channel.trim();
  const said = String(clip.caption || '').trim();
  // A title or caption the user typed replaces the automatic text everywhere:
  // the card, Copy and every send.
  const userText = options.manual !== false;
  const manualTitle = userText ? readManualTitle(clip.id) : '';
  const manual = userText ? readManualCaption(clip.id) : '';
  const description =
    manual ||
    [
      // What was said in the clip: the scene in the speaker's own words.
      said ? `In this clip: ${said}` : '',
      handle ? `Live clip from ${handle}'s stream.` : 'Live clip cut in PixelClip.',
      `Cut at ${when} · ${clip.seconds}s.`,
      clip.note,
    ]
      .filter(Boolean)
      .join('\n');

  // Tags come from the words in the clip, so a viewer can find it by its scene.
  const tags = new Set<string>(['live clip', 'stream highlight', 'shorts', 'clips']);
  for (const word of tagsFromCaption(said)) tags.add(word);
  if (handle) tags.add(handle);

  return {
    title: manualTitle || `${clip.title}${handle ? ` — ${handle}` : ''}`,
    description,
    tags: [...tags].slice(0, 15),
    privacy,
    categoryId: '20',
  };
}

export interface SendOptions {
  channel?: string;
  accessToken?: string | null;
  /** Upload progress for the one destination that reports it (YouTube). */
  onProgress?: (ratio: number) => void;
}

/**
 * The pre-post check for a finished live clip: the file's real length and shape
 * are read from the file itself, so a clip that a platform will refuse is
 * caught before the upload starts.
 */
export async function planLiveClip(
  clip: StoredLiveClip,
  blob: Blob,
  config: AutoPublishConfig,
  channel = '',
): Promise<BrainDecision> {
  const metadata = liveClipMetadata(clip, channel, config.privacy);
  const shape = await probeClip(blob);
  return decide(
    {
      seconds: shape?.seconds ?? clip.seconds,
      width: shape?.width,
      height: shape?.height,
      bytes: blob.size,
      metadata,
    },
    { platforms: config.platforms, recent: readHistory() },
  );
}

/**
 * Sends one clip to every destination that can take it, at the same time, and
 * reports the rest with the number that refuses them. YouTube uploads while
 * the relay posts the same file to Facebook and Instagram.
 */
export async function sendLiveClip(
  clip: StoredLiveClip,
  blob: Blob,
  config: AutoPublishConfig,
  options: SendOptions = {},
  planned?: BrainDecision,
): Promise<PublishResult[]> {
  const decision =
    planned ??
    decide(
      {
        seconds: clip.seconds,
        bytes: blob.size,
        metadata: liveClipMetadata(clip, options.channel ?? '', config.privacy),
      },
      { platforms: config.platforms, recent: readHistory() },
    );
  const metadata = decision.metadata;
  const fileName = `live-clip-${clip.id}.${clip.ext}`;
  const results: PublishResult[] = decision.refused.map((row) => ({
    platform: row.platform,
    ok: false,
    message: row.message,
  }));

  // A platform that has used its own daily room gets no upload: the platform
  // would refuse it, and a run of clips must not burn the day on errors.
  const rooms = filterByRoom(
    decision.destinations.filter((platform) => config.platforms.includes(platform)),
  );
  results.push(
    ...rooms.refused.map((row) => ({ platform: row.platform, ok: false, message: row.message })),
  );
  const allowed = rooms.allowed;

  // YouTube and the relay start together, so one clip goes to every platform
  // in one send instead of waiting for one platform to finish first.
  const tasks: Promise<PublishResult[]>[] = [];

  if (config.platforms.includes('youtube') && allowed.includes('youtube')) {
    tasks.push(
      (async (): Promise<PublishResult[]> => {
        const token = options.accessToken ?? readYouTubeToken();
        if (!token) {
          return [
            {
              platform: 'youtube',
              ok: false,
              message:
                'YouTube is not connected here (or the sign-in expired). Press Connect YouTube under “1 · Where clips go”, then send again.',
            },
          ];
        }
        try {
          const uploaded = await uploadToYouTube({
            accessToken: token,
            file: blob,
            metadata,
            onProgress: options.onProgress,
          });
          return [
            {
              platform: 'youtube',
              ok: true,
              id: uploaded.videoId,
              url: uploaded.url,
              message: 'Uploaded to YouTube.',
            },
          ];
        } catch (error) {
          return [
            {
              platform: 'youtube',
              ok: false,
              message: error instanceof Error ? error.message : 'YouTube refused the upload.',
            },
          ];
        }
      })(),
    );
  }

  const relayed = learnedSequence(
    allowed.filter((platform) => platform !== 'youtube'),
    learnSummary(),
  );
  if (relayed.length > 0) {
    tasks.push(
      (async (): Promise<PublishResult[]> => {
        try {
          return await postClipToRelay(
            { endpoint: SITE_RELAY_ENDPOINT, token: config.relayToken || undefined },
            { fileName, file: blob, metadata, platforms: relayed },
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : 'The relay rejected the upload.';
          return relayed.map((platform) => ({ platform, ok: false, message }));
        }
      })(),
    );
  }

  const settled = await Promise.all(tasks);
  for (const part of settled) results.push(...part);

  // An accepted post fills the platform's own window, so it is counted here.
  for (const row of results) if (row.ok) notePost(row.platform);
  // Only destinations that were really attempted teach the next send: a row
  // the app's own check held back never reached the platform.
  recordLearned(
    results.filter(
      (row) => !decision.refused.some((refused) => refused.platform === row.platform),
    ),
    { seconds: clip.seconds },
  );
  if (results.some((row) => row.ok)) {
    recordPost({ title: metadata.title, bytes: blob.size, at: Date.now() });
  }
  recordPublishResults(clip.id, results);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PUBLISHED_EVENT, { detail: { clipId: clip.id } }));
  }
  return results;
}

export type AutoPublishOutcome =
  | { kind: 'off' }
  /** Today's limit is used up, so this clip is not sent. */
  | { kind: 'blocked'; message: string }
  /** The pool holds too few ready clips, so this clip waits with them. */
  | { kind: 'held'; message: string }
  /** The clip holds a later slot and goes then, while this tab stays open. */
  | { kind: 'scheduled'; at: number; message: string }
  | { kind: 'sent'; results: PublishResult[] };

/** How long a send may start late and still count as "now" instead of a slot. */
const NOW_SLACK_MS = 1_500;

/**
 * Runs one send in its own time slot.
 *
 * The slot is taken before the upload starts, so two clips that finish together
 * never post together. A slot that is more than a moment away is kept by a timer
 * in this tab: a browser page cannot send anything after it closes, and the
 * card says so.
 */
export async function pacedSend(
  config: AutoPublishConfig,
  run: () => Promise<PublishResult[]>,
): Promise<AutoPublishOutcome> {
  const now = Date.now();
  // The learned pause is added to the user's own gap, never used instead of it.
  const learned = learnedGap(clampLimits(config).gapMinutes, learnSummary(now));
  const limits = clampLimits({ gapMinutes: learned.gapMinutes, perDay: config.perDay });
  const slot = reserveSlot(limits, now);
  if (!slot.ok) return { kind: 'blocked', message: slot.message };

  const waitMs = slot.at - now;
  if (waitMs > NOW_SLACK_MS) {
    window.setTimeout(() => {
      void run().catch(() => undefined);
    }, waitMs);
    return {
      kind: 'scheduled',
      at: slot.at,
      message: `Queued for ${formatSlotTime(slot.at)} — clips go out ${limits.gapMinutes} min apart, up to ${limits.perDay} a day. Keep this tab open.`,
    };
  }
  return { kind: 'sent', results: await run() };
}

/**
 * Called by the Live panel when a clip is finished. Reads "off" when the
 * automation is off or has nothing to send to, so an unconfigured app stays
 * silent instead of failing loudly on every clip.
 */
export async function autoPublishClip(
  clip: StoredLiveClip,
  blob: Blob,
  options: SendOptions = {},
): Promise<AutoPublishOutcome> {
  const config = effectiveAutoConfig(readAutoPublish());
  if (!config.enabled || config.platforms.length === 0) return { kind: 'off' };
  // The check runs before a slot is taken: a clip that no platform can take
  // must not spend one of the day's posts.
  const decision = await planLiveClip(clip, blob, config, options.channel ?? '');
  // The AutoClip & Publish tab shows this clip while it is sent, so the state
  // and the video are recorded here, where every live clip starts.
  const activityId = startSend({
    id: clip.id,
    title: clip.title,
    fileName: `live-clip-${clip.id}.${clip.ext}`,
    size: blob.size,
    seconds: clip.seconds,
    destinations: sendDestinations(config.platforms, decision.refused),
  });
  rememberPreview(activityId, blob);

  if (decision.verdict === 'hold') {
    const message = `${decision.headline} ${decision.reasons.join(' ')}`;
    patchSend(activityId, { stage: 'failed', message });
    return { kind: 'blocked', message };
  }

  // Every checked clip joins the pool. Nothing goes out until enough ready
  // clips wait there, so a burst cannot hit one account all at once.
  const row = entryFromDecision({
    id: clip.id,
    title: clip.title,
    seconds: clip.seconds,
    kind: 'live',
    decision,
    clip,
  });
  addToPool(row);
  const pool = poolStatus();
  if (!pool.enough || row.verdict !== 'ready') {
    const message =
      row.verdict === 'ready'
        ? heldMessage(pool)
        : `Held in the pool: this clip scored ${row.score} of 100, so it is not one of the ready clips. The pool sends the best ready clips only.`;
    patchSend(activityId, { stage: 'waiting', message });
    return { kind: 'held', message };
  }
  // It goes now, so it must not go again from the pool.
  removeFromPool(clip.id);

  const outcome = await pacedSend(config, async () => {
    patchSend(activityId, { stage: 'sending', progress: 0 });
    markDestinations(activityId, decision.destinations, 'sending');
    const results = await sendLiveClip(
      clip,
      blob,
      config,
      {
        ...options,
        onProgress: (ratio) => {
          patchSend(activityId, { progress: ratio });
          options.onProgress?.(ratio);
        },
      },
      decision,
    );
    finishSend(activityId, results);
    return results;
  });

  if (outcome.kind === 'scheduled') {
    patchSend(activityId, { stage: 'waiting', at: outcome.at, message: outcome.message });
  }
  if (outcome.kind === 'blocked') {
    // The clip never left, so it waits in the pool until today's count resets.
    addToPool(row);
    patchSend(activityId, { stage: 'waiting', message: outcome.message });
  }
  return outcome;
}
