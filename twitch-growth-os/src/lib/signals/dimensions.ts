/**
 * Multi-dimensional chat signals and viewer state labels.
 *
 * Every value comes from a fixed lexicon and simple counters over the captured
 * chat text: emotes, capitals, punctuation, question words and how many
 * different people spoke. There is no language model and no forecast of the
 * platform's recommendation system here.
 */
import type { ChatDimensions, ChatMessage, ViewerState } from '@/types/twitch-growth';
import { extractEmotes, scoreText } from './sentiment';

export const VIEWER_STATE_LABEL: Record<ViewerState, string> = {
  hyped: 'Hyped',
  curious: 'Curious',
  supportive: 'Supportive',
  critical: 'Critical',
  steady: 'Steady',
};

export const DIMENSION_KEYS: (keyof ChatDimensions)[] = [
  'hype',
  'positivity',
  'negativity',
  'curiosity',
  'community',
];

export const DIMENSION_LABEL: Record<keyof ChatDimensions, string> = {
  hype: 'Hype',
  positivity: 'Positive mood',
  negativity: 'Negative mood',
  curiosity: 'Curiosity',
  community: 'Community spread',
};

const QUESTION_STARTERS = new Set([
  'what',
  'why',
  'how',
  'when',
  'where',
  'who',
  'which',
  'anyone',
  'does',
  'did',
  'can',
  'could',
  'would',
  'should',
]);

const STRETCHED_WORD = /([a-z])\1{2,}/;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function emptyDimensions(): ChatDimensions {
  return { hype: 0, positivity: 0, negativity: 0, curiosity: 0, community: 0 };
}

/**
 * Score a window of chat across five dimensions, each in 0..1.
 * An empty window returns zeros, never a made-up default.
 */
export function dimensionsOfMessages(messages: ChatMessage[]): ChatDimensions {
  if (messages.length === 0) return emptyDimensions();

  let hype = 0;
  let positivity = 0;
  let negativity = 0;
  let curiosity = 0;
  let mentions = 0;
  const users = new Set<string>();

  for (const message of messages) {
    users.add(message.user);
    const text = message.text ?? '';
    const lower = text.toLowerCase();

    const emotes = message.emotes.length > 0 ? message.emotes : extractEmotes(text);
    const letters = text.replace(/[^A-Za-z]/g, '');
    const capitals = text.replace(/[^A-Z]/g, '').length;
    const capsBoost = letters.length >= 4 && capitals / letters.length >= 0.6 ? 0.3 : 0;
    const markBoost = /[!?]{2,}|!/.test(text) ? 0.2 : 0;
    const stretchBoost = STRETCHED_WORD.test(lower) ? 0.2 : 0;
    hype += clamp01(emotes.length * 0.35 + capsBoost + markBoost + stretchBoost);

    if (text.trim().length > 0) {
      const score = scoreText(text).score;
      positivity += Math.max(0, score);
      negativity += Math.max(0, -score);
    }

    const words = lower.split(/[^a-z']+/).filter(Boolean);
    if (lower.includes('?') || (words.length > 0 && QUESTION_STARTERS.has(words[0]))) {
      curiosity += 1;
    }

    if (/@[a-z0-9_]+/i.test(text)) mentions += 1;
  }

  const count = messages.length;
  return {
    hype: clamp01(hype / count),
    positivity: clamp01(positivity / count),
    negativity: clamp01(negativity / count),
    curiosity: clamp01(curiosity / count),
    community: clamp01(0.7 * (users.size / count) + 0.3 * (mentions / count)),
  };
}

/** Turn the five dimensions into one readable viewer-state label. */
export function classifyViewerState(dimensions: ChatDimensions): ViewerState {
  if (dimensions.negativity >= 0.3 && dimensions.negativity > dimensions.positivity) return 'critical';
  if (
    dimensions.curiosity >= 0.35 &&
    dimensions.curiosity >= 0.6 * Math.max(dimensions.hype, dimensions.positivity)
  ) {
    return 'curious';
  }
  if (dimensions.hype >= 0.45) return 'hyped';
  if (dimensions.positivity >= 0.2) return 'supportive';
  return 'steady';
}

export function emptyStateCounts(): Record<ViewerState, number> {
  return { hyped: 0, curious: 0, supportive: 0, critical: 0, steady: 0 };
}

export function countViewerStates(states: ViewerState[]): Record<ViewerState, number> {
  const counts = emptyStateCounts();
  for (const state of states) counts[state] += 1;
  return counts;
}
