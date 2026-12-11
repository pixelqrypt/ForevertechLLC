/**
 * What auto-send learned from real sends.
 *
 * The app has no model to call, so this is not a guess dressed as one: it is a
 * small ledger of the answers each platform gave, kept in this browser. From
 * real answers it takes three decisions, and every one can be read back on the
 * Auto-send progress card:
 *
 *   sequence  a platform that took the last clips goes before one that refused
 *   pause     each refusal in the last 6 hours adds 10 minutes to the gap
 *   pick      when a batch is bigger than today's free slots, the clips that
 *             look most like the accepted ones take the slots first — chosen
 *             with the same QUBO / QAOA solver the Clip Studio uses
 *
 * With no answers yet nothing is learned: the user's own order and gap stand,
 * and the card says so. The ledger holds only facts this app saw; a manual post
 * made elsewhere is invisible here.
 */
import { PLATFORMS } from './platforms';
import type { PublishPlatform, PublishResult } from './types';
import { runQaoa } from '@/lib/quantum/qaoa';
import type { QuboProblem } from '@/lib/quantum/qubo';

export const LEARN_KEY = 'tgos.publish.learn.v1';

/** Answers older than this no longer say anything about today's platforms. */
const KEEP_DAYS = 30;
const KEEP_ROWS = 300;
/** A refusal this recent still shapes the next send. */
const PAUSE_WINDOW_MS = 6 * 60 * 60 * 1000;
const PAUSE_STEP_MINUTES = 10;
const PAUSE_MAX_MINUTES = 30;

const PLATFORM_IDS = new Set<PublishPlatform>(PLATFORMS.map((platform) => platform.id));

export interface LearnedAnswer {
  platform: PublishPlatform;
  ok: boolean;
  at: number;
  /** Length of the clip, so accepted lengths can be learned too. */
  seconds?: number;
  message?: string;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStore(): Store | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function toAnswer(value: unknown): LearnedAnswer | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Partial<LearnedAnswer>;
  if (typeof row.platform !== 'string' || !PLATFORM_IDS.has(row.platform as PublishPlatform)) {
    return null;
  }
  if (typeof row.ok !== 'boolean' || typeof row.at !== 'number') return null;
  return {
    platform: row.platform as PublishPlatform,
    ok: row.ok,
    at: row.at,
    ...(typeof row.seconds === 'number' && Number.isFinite(row.seconds)
      ? { seconds: row.seconds }
      : {}),
    ...(typeof row.message === 'string' && row.message ? { message: row.message } : {}),
  };
}

export function readLearned(store: Store | null = defaultStore(), now = Date.now()): LearnedAnswer[] {
  if (!store) return [];
  try {
    const raw = store.getItem(LEARN_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const oldest = now - KEEP_DAYS * 24 * 60 * 60 * 1000;
    return parsed
      .map(toAnswer)
      .filter((row): row is LearnedAnswer => Boolean(row) && row!.at > oldest)
      .sort((left, right) => right.at - left.at)
      .slice(0, KEEP_ROWS);
  } catch {
    return [];
  }
}

/**
 * Adds the answers a send really got. Destinations the app's own check held back
 * never reached the platform, so the caller passes only attempted rows.
 */
export function recordLearned(
  results: PublishResult[],
  options: { at?: number; seconds?: number } = {},
  store: Store | null = defaultStore(),
): void {
  if (!store || results.length === 0) return;
  const at = options.at ?? Date.now();
  const fresh: LearnedAnswer[] = results
    .filter((row) => PLATFORM_IDS.has(row.platform))
    .map((row) => ({
      platform: row.platform,
      ok: row.ok,
      at,
      ...(options.seconds !== undefined ? { seconds: options.seconds } : {}),
      ...(row.message ? { message: row.message.slice(0, 200) } : {}),
    }));
  if (fresh.length === 0) return;
  try {
    store.setItem(LEARN_KEY, JSON.stringify([...fresh, ...readLearned(store, at)].slice(0, KEEP_ROWS)));
  } catch {
    // Private mode or a full quota: the next send simply learns nothing new.
  }
}

export interface PlatformRecord {
  platform: PublishPlatform;
  answers: number;
  accepted: number;
  refused: number;
  /** Accepted / answers, 0 to 1. */
  rate: number;
  lastAt: number;
  lastOk: boolean;
  lastMessage?: string;
}

export interface LearnSummary {
  answers: number;
  accepted: number;
  refused: number;
  platforms: PlatformRecord[];
  /** The local hour with the most accepted sends, or null. */
  bestHour: number | null;
  /** The middle length of the clips that were accepted, or null. */
  bestSeconds: number | null;
  /** Extra minutes to add to the gap after recent refusals. */
  pauseMinutes: number;
  /** True once any answer exists. */
  learned: boolean;
  /** One plain sentence about what the ledger holds. */
  note: string;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

export function learnSummary(now = Date.now(), store: Store | null = defaultStore()): LearnSummary {
  const answers = readLearned(store, now);
  const byPlatform = new Map<PublishPlatform, PlatformRecord>();

  for (const answer of answers) {
    const row = byPlatform.get(answer.platform) ?? {
      platform: answer.platform,
      answers: 0,
      accepted: 0,
      refused: 0,
      rate: 0,
      lastAt: 0,
      lastOk: false,
    };
    row.answers += 1;
    if (answer.ok) row.accepted += 1;
    else row.refused += 1;
    if (answer.at >= row.lastAt) {
      row.lastAt = answer.at;
      row.lastOk = answer.ok;
      row.lastMessage = answer.message;
    }
    byPlatform.set(answer.platform, row);
  }

  const platforms = [...byPlatform.values()]
    .map((row) => ({ ...row, rate: row.answers > 0 ? row.accepted / row.answers : 0 }))
    .sort((left, right) => right.rate - left.rate || right.lastAt - left.lastAt);

  const accepted = answers.filter((answer) => answer.ok);
  const hours = new Map<number, number>();
  for (const answer of accepted) {
    const hour = new Date(answer.at).getHours();
    hours.set(hour, (hours.get(hour) ?? 0) + 1);
  }
  let bestHour: number | null = null;
  for (const [hour, count] of hours) {
    if (bestHour === null || count > (hours.get(bestHour) ?? 0)) bestHour = hour;
  }

  const bestSeconds = median(
    accepted
      .map((answer) => answer.seconds)
      .filter((seconds): seconds is number => typeof seconds === 'number' && seconds > 0),
  );

  const recentRefusals = answers.filter(
    (answer) => !answer.ok && now - answer.at <= PAUSE_WINDOW_MS,
  ).length;
  const pauseMinutes = Math.min(PAUSE_MAX_MINUTES, recentRefusals * PAUSE_STEP_MINUTES);

  return {
    answers: answers.length,
    accepted: accepted.length,
    refused: answers.length - accepted.length,
    platforms,
    bestHour,
    bestSeconds,
    pauseMinutes,
    learned: answers.length > 0,
    note:
      answers.length === 0
        ? 'No answer from a platform yet, so auto-send keeps your own order and gap.'
        : `Learned from ${answers.length} answer${answers.length === 1 ? '' : 's'}: ${accepted.length} took the clip, ${answers.length - accepted.length} refused it.`,
  };
}

/**
 * The order to try destinations in: platforms that took more clips go first,
 * platforms with no history keep their place in the middle, and a platform that
 * has refused more than it took goes last.
 */
export function learnedSequence(
  platforms: PublishPlatform[],
  summary: LearnSummary,
): PublishPlatform[] {
  const rank = (platform: PublishPlatform): number => {
    const row = summary.platforms.find((entry) => entry.platform === platform);
    if (!row || row.answers === 0) return 1;
    return row.rate >= 0.5 ? 0 : 2;
  };
  const rateOf = (platform: PublishPlatform): number =>
    summary.platforms.find((entry) => entry.platform === platform)?.rate ?? 0;
  return [...platforms].sort((left, right) => {
    const byRank = rank(left) - rank(right);
    if (byRank !== 0) return byRank;
    const byRate = rateOf(right) - rateOf(left);
    return byRate !== 0 ? byRate : platforms.indexOf(left) - platforms.indexOf(right);
  });
}

/** The user's gap plus the learned pause, with the reason in words. */
export function learnedGap(
  baseGapMinutes: number,
  summary: LearnSummary,
): { gapMinutes: number; extraMinutes: number; why: string } {
  return {
    gapMinutes: baseGapMinutes + summary.pauseMinutes,
    extraMinutes: summary.pauseMinutes,
    why:
      summary.pauseMinutes > 0
        ? `A platform refused a clip in the last 6 hours, so auto-send waits ${summary.pauseMinutes} minutes more.`
        : 'No refusal in the last 6 hours, so the gap is your own setting.',
  };
}

export interface PickCandidate {
  id: string;
  title: string;
  seconds: number;
  /** Where the clip sits in the stream, so the picks can be spread out. */
  startMs?: number;
}

/** Two picks closer than this come from the same moment, so they overlap in feel. */
const SPREAD_MS = 10 * 60 * 1000;

export interface SendPick {
  /** Candidates in the order they should take the free slots. */
  ids: string[];
  /** How many slots were offered. */
  slots: number;
  /** The solver that answered. */
  method: string;
  /** One plain sentence for the card. */
  note: string;
}

function normalTitle(title: string): string {
  return title
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** How much a clip looks like the ones a platform already took. */
export function likenessOf(candidate: PickCandidate, summary: LearnSummary): number {
  const best = summary.bestSeconds;
  if (best === null || candidate.seconds <= 0) return 1;
  const gap = Math.abs(candidate.seconds - best);
  return Math.max(0.1, 1 - gap / Math.max(10, best * 2));
}

/**
 * Which finished clips should take today's free slots, and in what order.
 *
 * This is the same kind of problem the Clip Studio solves: choose at most `k`
 * items, and an item's value is how much it resembles what was accepted before.
 * Two clips with the same title are penalised, because posting both looks like
 * one video posted twice. QAOA on the browser simulator answers it; on more
 * candidates than it can hold, its classical fallback answers instead, and the
 * card names which one ran.
 */
export function pickForToday(
  candidates: PickCandidate[],
  slots: number,
  summary: LearnSummary,
): SendPick {
  const count = candidates.length;
  const free = Math.max(1, Math.min(Math.round(slots) || 1, count || 1));
  if (count === 0) {
    return { ids: [], slots: free, method: 'none', note: 'No clip is waiting for a slot.' };
  }

  const weights = candidates.map((candidate) => likenessOf(candidate, summary));
  const maxWeight = Math.max(1, ...weights);
  const budget = count <= free ? 0 : 1.2 * maxWeight;
  const Q: number[][] = Array.from({ length: count }, () => new Array<number>(count).fill(0));

  for (let i = 0; i < count; i += 1) {
    Q[i][i] = -weights[i] + budget * (1 - 2 * free);
    for (let j = i + 1; j < count; j += 1) {
      const sameTitle =
        normalTitle(candidates[i].title) !== '' &&
        normalTitle(candidates[i].title) === normalTitle(candidates[j].title);
      const closeInTime =
        typeof candidates[i].startMs === 'number' &&
        typeof candidates[j].startMs === 'number' &&
        Math.abs((candidates[i].startMs as number) - (candidates[j].startMs as number)) <
          SPREAD_MS;
      Q[i][j] =
        2 * budget +
        (sameTitle ? 5 * maxWeight : 0) +
        (closeInTime ? 1.5 * maxWeight : 0);
    }
  }

  const problem: QuboProblem = {
    n: count,
    Q,
    offset: budget * free * free,
    labels: candidates.map((candidate) => candidate.id),
    maxClips: free,
  };

  const solution = runQaoa(problem, { layers: 2, shots: 256 });
  const chosen = solution.selected
    .map((index) => candidates[index])
    .filter((candidate): candidate is PickCandidate => Boolean(candidate))
    // A shallow circuit can hold one item too many; the slot count decides.
    .slice(0, free);
  const picked =
    chosen.length > 0
      ? chosen
      : [...candidates]
          .sort((left, right) => likenessOf(right, summary) - likenessOf(left, summary))
          .slice(0, free);
  const pickedIds = new Set(picked.map((candidate) => candidate.id));
  const order = [...picked, ...candidates.filter((candidate) => !pickedIds.has(candidate.id))];

  const method =
    solution.method === 'qaoa'
      ? `QAOA · ${solution.qubits} qubits · p=${solution.layers}`
      : solution.method === 'exact'
        ? 'exact search'
        : 'classical search';

  return {
    ids: order.map((candidate) => candidate.id),
    slots: free,
    method,
    note:
      count <= free
        ? `Every clip fits today's ${free} slot${free === 1 ? '' : 's'}.`
        : `Smart pick from ${count} clips: the ${picked.length} that look most like the accepted ones and sit apart in the stream take today's ${free} slot${free === 1 ? '' : 's'}. Solved with ${method}.`,
  };
}
