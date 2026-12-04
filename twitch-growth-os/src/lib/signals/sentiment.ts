/**
 * Small, explicit sentiment lexicon.
 *
 * This is a lexical model, not a language model: it scores the chat text it is
 * given and nothing more. Every weight is listed here so the result is
 * inspectable and reproducible.
 */

const POSITIVE: Record<string, number> = {
  good: 0.6,
  great: 0.8,
  amazing: 0.9,
  awesome: 0.9,
  incredible: 0.9,
  insane: 0.7,
  epic: 0.8,
  love: 0.8,
  loved: 0.8,
  loving: 0.7,
  nice: 0.5,
  clean: 0.5,
  fire: 0.7,
  baked: 0.3,
  cool: 0.5,
  best: 0.8,
  better: 0.4,
  win: 0.6,
  winning: 0.6,
  won: 0.6,
  yes: 0.3,
  yay: 0.5,
  hype: 0.7,
  pog: 0.8,
  poggers: 0.8,
  letsgo: 0.8,
  gg: 0.4,
  clutch: 0.7,
  cracked: 0.6,
  goat: 0.7,
  beautiful: 0.7,
  perfect: 0.8,
  satisfying: 0.6,
  helpful: 0.5,
  thanks: 0.5,
  thank: 0.4,
  wow: 0.4,
  woah: 0.4,
  cleanest: 0.7,
  smooth: 0.5,
  fast: 0.4,
  smart: 0.5,
  brilliant: 0.8,
  genius: 0.8,
  finally: 0.4,
  shipped: 0.5,
  done: 0.3,
  works: 0.5,
  working: 0.4,
  accurate: 0.5,
  underrated: 0.5,
};

const NEGATIVE: Record<string, number> = {
  bad: -0.6,
  terrible: -0.9,
  awful: -0.9,
  horrible: -0.9,
  trash: -0.8,
  garbage: -0.8,
  sucks: -0.8,
  suck: -0.7,
  hate: -0.8,
  hated: -0.8,
  boring: -0.6,
  lame: -0.6,
  cringe: -0.6,
  lag: -0.5,
  laggy: -0.6,
  broken: -0.8,
  bug: -0.5,
  buggy: -0.6,
  crash: -0.7,
  crashed: -0.8,
  slow: -0.4,
  wrong: -0.5,
  fail: -0.7,
  failed: -0.8,
  rip: -0.4,
  sad: -0.5,
  annoying: -0.6,
  confused: -0.3,
  lost: -0.4,
  lose: -0.4,
  losing: -0.5,
  scam: -0.9,
  refund: -0.4,
  expensive: -0.3,
  ugly: -0.7,
  mid: -0.4,
  worst: -0.9,
  no: -0.2,
  nope: -0.4,
  stop: -0.3,
  muted: -0.4,
  dead: -0.5,
  deadge: -0.5,
};

/** Emotes carry mood on Twitch far more than words do. */
const POSITIVE_EMOTES: Record<string, number> = {
  kekw: 0.5,
  lul: 0.5,
  lulw: 0.5,
  omegalul: 0.6,
  pogchamp: 0.8,
  pog: 0.7,
  poggers: 0.8,
  hypesquid: 0.8,
  hyperclap: 0.7,
  catjam: 0.6,
  pepejam: 0.6,
  feelsgoodman: 0.7,
  feelsthinkingman: 0.1,
  ez: 0.5,
  clap: 0.5,
  fire: 0.6,
  heart: 0.6,
  love: 0.7,
  pogu: 0.7,
  pepega: -0.1,
  monkas: -0.4,
  sadge: -0.6,
  biblethump: -0.7,
  pepehands: -0.6,
  weep: -0.6,
  notlikethis: -0.7,
  fail: -0.6,
  wut: -0.2,
};

const NEGATIONS = new Set([
  'not',
  'no',
  'never',
  'cant',
  "can't",
  'dont',
  "don't",
  'isnt',
  "isn't",
  'wasnt',
  "wasn't",
  'aint',
  "ain't",
]);

const INTENSIFIERS: Record<string, number> = {
  very: 1.4,
  really: 1.4,
  so: 1.3,
  super: 1.4,
  extremely: 1.6,
  absolutely: 1.5,
  too: 1.2,
  insanely: 1.6,
  literally: 1.2,
};

const TOKEN_SPLIT = /[^a-z0-9']+/g;

export interface SentimentResult {
  /** -1 .. 1 */
  score: number;
  positive: number;
  negative: number;
  tokens: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Score a single chat line. Returns a value in [-1, 1] where 0 is neutral.
 * `scoreText` is deliberately linear and additive, so a long neutral message
 * cannot out-score a short emphatic one by volume alone (the sum is divided by
 * the number of sentiment-bearing tokens).
 */
export function scoreText(text: string): SentimentResult {
  const normalised = text.toLowerCase().replace(/[!?]+/g, ' ');
  const tokens = normalised.split(TOKEN_SPLIT).filter(Boolean);

  let positive = 0;
  let negative = 0;
  let hits = 0;
  let multiplier = 1;
  let negated = false;

  for (const token of tokens) {
    if (NEGATIONS.has(token)) {
      negated = true;
      continue;
    }
    if (INTENSIFIERS[token]) {
      multiplier = INTENSIFIERS[token];
      continue;
    }

    const word = POSITIVE[token];
    const emote = POSITIVE_EMOTES[token];
    const bad = NEGATIVE[token];

    let value = 0;
    if (word !== undefined) value = word;
    else if (emote !== undefined) value = emote;
    else if (bad !== undefined) value = bad;

    if (value === 0) continue;

    if (negated) value = -value * 0.8;
    value *= multiplier;

    if (value > 0) positive += value;
    else negative += -value;

    hits += 1;
    multiplier = 1;
    negated = false;
  }

  // Exclamation run = emphasis, capped so "!!!!!!!!" cannot dominate.
  const marks = (text.match(/!/g) ?? []).length;
  if (hits > 0 && marks > 0) {
    const boost = 1 + Math.min(marks, 3) * 0.1;
    positive *= boost;
    negative *= boost;
  }

  const denominator = Math.max(hits, 1);
  const score = clamp((positive - negative) / denominator, -1, 1);

  return { score, positive, negative, tokens: tokens.length };
}

/** Extract `:emote:` names and bare capitalised emote words from a message. */
export function extractEmotes(text: string): string[] {
  const found = new Set<string>();

  const colon = text.matchAll(/:([a-zA-Z0-9_]{2,30}):/g);
  for (const match of colon) found.add(match[1]);

  // Twitch emotes are usually written in CamelCase or ALLCAPS without colons.
  for (const word of text.split(/\s+/)) {
    const clean = word.replace(/[^A-Za-z0-9_]/g, '');
    if (clean.length < 3) continue;
    if (/^[A-Z]{3,}$/.test(clean) || /^[A-Z][a-z]+[A-Z]/.test(clean)) {
      found.add(clean);
    }
  }

  return [...found];
}

export function classifySentiment(score: number): 'positive' | 'neutral' | 'negative' {
  if (score > 0.15) return 'positive';
  if (score < -0.15) return 'negative';
  return 'neutral';
}
