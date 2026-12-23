import type {
  AnalyzeOptions,
  EmoteTally,
  Moment,
  QuoteLine,
  SignalBucket,
  SignalReport,
  ChatMessage,
  ChatDimensions,
  QuantumSummary,
} from '@/types/twitch-growth';
import { extractEmotes, scoreText } from './sentiment';
import {
  VIEWER_STATE_LABEL,
  classifyViewerState,
  countViewerStates,
  dimensionsOfMessages,
} from './dimensions';
import { quantumScoresFor, solveMomentSet } from '@/lib/quantum/dimension';

const DEFAULTS = {
  bucketMs: 5_000,
  clipSeconds: 30,
  zThreshold: 2.5,
  minGapMs: 30_000,
  maxMoments: 8,
};

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** "1:04:12" style clock for a millisecond offset. */
export function formatOffset(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/** Seconds-since-start form used by Twitch VOD links (`?t=1h2m3s`). */
export function twitchTimeParam(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${hours > 0 ? `${hours}h` : ''}${minutes > 0 ? `${minutes}m` : ''}${seconds}s`;
}

interface BucketAccumulator {
  count: number;
  users: Set<string>;
  emotes: Map<string, number>;
  emoteTotal: number;
  sentimentSum: number;
  sentimentHits: number;
  window: ChatMessage[];
}

/**
 * Turn raw chat into a per-bucket timeline and detect breakthrough moments.
 *
 * The detector is a robust z-score over chat volume combined with independent
 * signals (unique chatters, emote density, sentiment intensity). Volume alone
 * is easy to game with spam, so a bucket that only has repeats from one user
 * scores lower than a bucket with a wide, emotive audience response.
 */
export function analyzeChat(
  messages: ChatMessage[],
  options: AnalyzeOptions = {},
): SignalReport {
  const bucketMs = Math.max(1_000, options.bucketMs ?? DEFAULTS.bucketMs);
  const clipSeconds = Math.max(5, options.clipSeconds ?? DEFAULTS.clipSeconds);
  const zThreshold = options.zThreshold ?? DEFAULTS.zThreshold;
  const minGapMs = options.minGapMs ?? Math.max(clipSeconds * 1_000, DEFAULTS.minGapMs);
  const maxMoments = options.maxMoments ?? DEFAULTS.maxMoments;

  const ordered = [...messages].sort((a, b) => a.offsetMs - b.offsetMs);
  const durationMs = ordered.length > 0 ? Math.max(ordered[ordered.length - 1].offsetMs, 1) : 0;
  const bucketCount = Math.max(3, Math.ceil((durationMs + 1) / bucketMs));

  const accumulators: BucketAccumulator[] = Array.from({ length: bucketCount }, () => ({
    count: 0,
    users: new Set<string>(),
    emotes: new Map<string, number>(),
    emoteTotal: 0,
    sentimentSum: 0,
    sentimentHits: 0,
    window: [],
  }));

  const globalEmotes = new Map<string, number>();
  const globalUsers = new Set<string>();
  let globalSentimentSum = 0;
  let globalSentimentHits = 0;

  for (const message of ordered) {
    const index = Math.min(bucketCount - 1, Math.floor(message.offsetMs / bucketMs));
    const bucket = accumulators[index];
    bucket.count += 1;
    bucket.users.add(message.user);
    bucket.window.push(message);
    globalUsers.add(message.user);

    const emotes = message.emotes.length > 0 ? message.emotes : extractEmotes(message.text);
    bucket.emoteTotal += emotes.length;
    for (const emote of emotes) {
      bucket.emotes.set(emote, (bucket.emotes.get(emote) ?? 0) + 1);
      globalEmotes.set(emote, (globalEmotes.get(emote) ?? 0) + 1);
    }

    if (message.text.trim().length > 0) {
      const sentiment = scoreText(message.text);
      bucket.sentimentSum += sentiment.score;
      bucket.sentimentHits += 1;
      globalSentimentSum += sentiment.score;
      globalSentimentHits += 1;
    }
  }

  const counts = accumulators.map((bucket) => bucket.count);
  const baseline = median(counts);
  const mad = median(counts.map((count) => Math.abs(count - baseline)));
  // 1.4826 turns the MAD into a standard-deviation equivalent for normal data.
  const sigma = Math.max(1.4826 * mad, 1);

  const maxUnique = Math.max(1, ...accumulators.map((bucket) => bucket.users.size));
  const maxEmoteDensity = Math.max(
    1e-6,
    ...accumulators.map((bucket) => bucket.emoteTotal / Math.max(bucket.count, 1)),
  );

  const buckets: SignalBucket[] = accumulators.map((bucket, index) => {
    const sentiment = bucket.sentimentHits > 0 ? bucket.sentimentSum / bucket.sentimentHits : 0;
    const velocityZ = (bucket.count - baseline) / sigma;
    const emoteDensity = bucket.emoteTotal / Math.max(bucket.count, 1) / maxEmoteDensity;
    const uniqueNorm = bucket.users.size / maxUnique;
    const volumeNorm = clamp01(velocityZ / 4);
    const score =
      0.45 * volumeNorm +
      0.2 * uniqueNorm +
      0.2 * clamp01(emoteDensity) +
      0.15 * Math.abs(sentiment);

    const dimensions = dimensionsOfMessages(bucket.window);

    return {
      index,
      startMs: index * bucketMs,
      endMs: (index + 1) * bucketMs,
      messages: bucket.count,
      uniqueChatters: bucket.users.size,
      emoteCount: bucket.emoteTotal,
      emoteDensity: clamp01(emoteDensity),
      sentiment,
      velocityZ,
      score: clamp01(score),
      dimensions,
      state: classifyViewerState(dimensions),
    };
  });

  /* ---------------- peak detection ---------------- */

  const peakCandidates = buckets.filter((bucket, index) => {
    if (bucket.velocityZ < zThreshold) return false;
    const previous = buckets[index - 1];
    const next = buckets[index + 1];
    if (previous && previous.messages > bucket.messages) return false;
    if (next && next.messages > bucket.messages) return false;
    return true;
  });

  peakCandidates.sort((a, b) => b.score - a.score);

  const accepted: SignalBucket[] = [];
  for (const candidate of peakCandidates) {
    if (accepted.length >= maxMoments) break;
    const tooClose = accepted.some(
      (bucket) => Math.abs(bucket.startMs - candidate.startMs) < minGapMs,
    );
    if (!tooClose) accepted.push(candidate);
  }

  accepted.sort((a, b) => a.startMs - b.startMs);

  /* ---------------- moments ---------------- */

  const moments: Moment[] = accepted.map((peak, momentIndex) => {
    const half = (clipSeconds * 1_000) / 2;
    const centre = peak.startMs + bucketMs / 2;
    const startMs = Math.max(0, Math.min(durationMs - clipSeconds * 1_000, centre - half));
    const endMs = Math.min(Math.max(durationMs, startMs + clipSeconds * 1_000), startMs + clipSeconds * 1_000);

    const windowMessages = ordered.filter(
      (message) => message.offsetMs >= startMs && message.offsetMs < endMs,
    );

    const users = new Set(windowMessages.map((message) => message.user));
    const emotes = new Map<string, number>();
    for (const message of windowMessages) {
      for (const emote of message.emotes) emotes.set(emote, (emotes.get(emote) ?? 0) + 1);
    }

    const topEmotes: EmoteTally[] = [...emotes.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 4);

    const quotes: QuoteLine[] = windowMessages
      .filter((message) => message.text.trim().length > 3 && message.text.length <= 160)
      .map((message) => ({
        user: message.user,
        text: message.text.trim(),
        // Long, emotive, exclamation-heavy lines read better as captions.
        weight:
          Math.min(message.text.length, 120) / 120 +
          (message.text.match(/!/g) ?? []).length * 0.15 +
          message.emotes.length * 0.1,
      }))
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 3)
      .map(({ user, text }) => ({ user, text }));

    const windowSentimentSum = windowMessages.reduce(
      (total, message) => total + scoreText(message.text).score,
      0,
    );
    const sentiment = windowMessages.length > 0 ? windowSentimentSum / windowMessages.length : 0;

    const windowBuckets = buckets.filter(
      (bucket) => bucket.startMs < endMs && bucket.endMs > startMs,
    );
    const bestBucket = windowBuckets.reduce(
      (best, bucket) => (bucket.score > best.score ? bucket : best),
      peak,
    );

    const messageRate = windowMessages.length / clipSeconds;
    const ratio = baseline > 0 ? peak.messages / baseline : peak.messages;
    const trendScore = Math.round(
      100 *
        clamp01(
          0.4 * clamp01(peak.velocityZ / 6) +
            0.25 * (users.size / Math.max(1, windowMessages.length)) +
            0.2 * clamp01(topEmotes.length / 4) +
            0.15 * Math.abs(sentiment),
        ),
    );

    const windowDimensions = dimensionsOfMessages(windowMessages);
    const state = classifyViewerState(windowDimensions);

    const reasons = [
      `${ratio >= 1.5 ? ratio.toFixed(1) : '1.0'}× resting chat rate (${peak.messages} messages in ${Math.round(bucketMs / 1000)}s)`,
      `${users.size} unique chatters · ${messageRate.toFixed(1)}/s`,
    ];
    if (topEmotes[0]) reasons.push(`${topEmotes[0].name} ×${topEmotes[0].count}`);
    if (Math.abs(sentiment) > 0.15) {
      reasons.push(`sentiment ${sentiment > 0 ? '+' : ''}${sentiment.toFixed(2)}`);
    }
    if (state !== 'steady') {
      reasons.push(`viewer state: ${VIEWER_STATE_LABEL[state].toLowerCase()}`);
    }

    return {
      id: `moment-${momentIndex + 1}-${Math.round(startMs / 1000)}`,
      peakMs: centre,
      startMs,
      endMs,
      messages: windowMessages.length,
      uniqueChatters: users.size,
      emoteCount: [...emotes.values()].reduce((total, count) => total + count, 0),
      topEmotes,
      topMessages: quotes,
      sentiment,
      score: clamp01(0.6 * bestBucket.score + 0.4 * peak.score),
      trendScore,
      reasons,
      state,
      dimensions: windowDimensions,
      quantumScore: 0,
      quantumSelected: false,
      bucketIndex: peak.index,
    };
  });

  /* ---------------- quantum dimension ---------------- */

  const quantumPass = moments.length > 0 ? solveMomentSet(moments) : null;
  if (quantumPass) {
    const scores = quantumScoresFor(moments.length, quantumPass.selection);
    const selectedSet = new Set(quantumPass.selection.selected);
    for (let index = 0; index < moments.length; index += 1) {
      moments[index] = {
        ...moments[index],
        quantumScore: scores[index],
        quantumSelected: selectedSet.has(index),
      };
    }
  }

  const quantum: QuantumSummary = quantumPass
    ? {
        selectedIds: quantumPass.selection.selected
          .map((index) => moments[index]?.id)
          .filter((id): id is string => Boolean(id)),
        method: quantumPass.selection.method,
        variables: quantumPass.selection.variables,
        qubits: quantumPass.selection.qubits,
        layers: quantumPass.selection.layers,
        energy: quantumPass.selection.energy,
        exactEnergy: quantumPass.selection.exactEnergy,
        bitstring: quantumPass.selection.bitstring,
        elapsedMs: quantumPass.selection.elapsedMs,
        seed: quantumPass.selection.seed,
      }
    : {
        selectedIds: [],
        method: 'qaoa',
        variables: 0,
        energy: 0,
        elapsedMs: 0,
      };

  const topEmotes: EmoteTally[] = [...globalEmotes.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  const peakMessagesPerMinute =
    buckets.length > 0 ? Math.round((Math.max(...counts) * 60_000) / bucketMs) : 0;

  const dimensions = dimensionsOfMessages(ordered);
  const stateCounts = countViewerStates(buckets.map((bucket) => bucket.state));

  return {
    buckets,
    moments,
    messageCount: ordered.length,
    uniqueChatters: globalUsers.size,
    durationMs,
    bucketMs,
    baseline,
    mad,
    overallSentiment: globalSentimentHits > 0 ? globalSentimentSum / globalSentimentHits : 0,
    dimensions,
    dominantState: classifyViewerState(dimensions),
    stateCounts,
    quantum,
    topEmotes,
    peakMessagesPerMinute,
  };
}

/** Downsample buckets so a chart stays readable on a phone. */
export function compressBuckets(buckets: SignalBucket[], target = 90): SignalBucket[] {
  if (buckets.length <= target) return buckets;
  const size = Math.ceil(buckets.length / target);
  const compressed: SignalBucket[] = [];

  for (let index = 0; index < buckets.length; index += size) {
    const slice = buckets.slice(index, index + size);
    const keys: (keyof ChatDimensions)[] = ['hype', 'positivity', 'negativity', 'curiosity', 'community'];
    const dimensions = keys.reduce((merged, key) => {
      merged[key] =
        slice.reduce((total, bucket) => total + bucket.dimensions[key], 0) / Math.max(slice.length, 1);
      return merged;
    }, {} as ChatDimensions);
    compressed.push({
      index: compressed.length,
      startMs: slice[0].startMs,
      endMs: slice[slice.length - 1].endMs,
      messages: slice.reduce((total, bucket) => total + bucket.messages, 0),
      uniqueChatters: Math.max(...slice.map((bucket) => bucket.uniqueChatters)),
      emoteCount: slice.reduce((total, bucket) => total + bucket.emoteCount, 0),
      emoteDensity: Math.max(...slice.map((bucket) => bucket.emoteDensity)),
      sentiment:
        slice.reduce((total, bucket) => total + bucket.sentiment, 0) / Math.max(slice.length, 1),
      velocityZ: Math.max(...slice.map((bucket) => bucket.velocityZ)),
      score: Math.max(...slice.map((bucket) => bucket.score)),
      dimensions,
      state: classifyViewerState(dimensions),
    });
  }

  return compressed;
}
