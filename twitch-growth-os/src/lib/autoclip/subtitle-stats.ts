/**
 * Local subtitle scores. Nothing leaves the browser.
 *
 * Runs count every transcription attempt, so the panel can show how often a
 * clip got words. A score compares the last transcript with the correct words
 * the user types, using word error rate: wrong, missing and extra words divided
 * by the number of correct words.
 */
export const SUBTITLE_STATS_KEY = 'tgos.subtitles.stats.v1';
export const SUBTITLE_LAST_KEY = 'tgos.subtitles.last.v1';
export const SUBTITLE_STATS_EVENT = 'tgos:subtitle-stats';

export interface SubtitleRun {
  ok: boolean;
  model: string;
  seconds: number;
  cueCount: number;
  at: number;
}

export interface AccuracyScore {
  model: string;
  accuracy: number;
  errors: number;
  referenceWords: number;
  at: number;
}

export interface SubtitleStats {
  runs: SubtitleRun[];
  scores: AccuracyScore[];
}

export interface LastTranscript {
  text: string;
  model: string;
  cueCount: number;
  at: number;
}

export interface TranscriptScore {
  accuracy: number;
  errors: number;
  substitutions: number;
  deletions: number;
  insertions: number;
  referenceWords: number;
  hypothesisWords: number;
}

const MAX_RUNS = 100;
const MAX_SCORES = 20;

function emptyStats(): SubtitleStats {
  return { runs: [], scores: [] };
}

export function readSubtitleStats(): SubtitleStats {
  try {
    const raw = window.localStorage.getItem(SUBTITLE_STATS_KEY);
    if (!raw) return emptyStats();
    const parsed = JSON.parse(raw) as Partial<SubtitleStats>;
    const runs = Array.isArray(parsed?.runs)
      ? parsed.runs.filter(
          (row): row is SubtitleRun =>
            !!row &&
            typeof row === 'object' &&
            typeof row.ok === 'boolean' &&
            typeof row.model === 'string' &&
            typeof row.seconds === 'number' &&
            typeof row.cueCount === 'number' &&
            typeof row.at === 'number',
        )
      : [];
    const scores = Array.isArray(parsed?.scores)
      ? parsed.scores.filter(
          (row): row is AccuracyScore =>
            !!row &&
            typeof row === 'object' &&
            typeof row.model === 'string' &&
            typeof row.accuracy === 'number' &&
            typeof row.errors === 'number' &&
            typeof row.at === 'number',
        )
      : [];
    return {
      runs: runs.slice(-MAX_RUNS),
      scores: scores.slice(-MAX_SCORES).map((row) => ({
        ...row,
        referenceWords: typeof row.referenceWords === 'number' ? row.referenceWords : 0,
      })),
    };
  } catch {
    return emptyStats();
  }
}

function writeStats(stats: SubtitleStats): void {
  try {
    window.localStorage.setItem(SUBTITLE_STATS_KEY, JSON.stringify(stats));
    window.dispatchEvent(new Event(SUBTITLE_STATS_EVENT));
  } catch {
    // Scoring still shows in this tab even when storage is full.
  }
}

export function recordSubtitleRun(input: {
  ok: boolean;
  model: string;
  seconds: number;
  cueCount: number;
  text: string;
}): void {
  if (typeof window === 'undefined') return;
  try {
    const stats = readSubtitleStats();
    const at = Date.now();
    stats.runs = [
      ...stats.runs,
      {
        ok: input.ok,
        model: input.model,
        seconds: Math.max(0, Math.round(input.seconds * 10) / 10),
        cueCount: input.cueCount,
        at,
      },
    ].slice(-MAX_RUNS);
    writeStats(stats);
    window.localStorage.setItem(
      SUBTITLE_LAST_KEY,
      JSON.stringify({
        text: input.text,
        model: input.model,
        cueCount: input.cueCount,
        at,
      } satisfies LastTranscript),
    );
  } catch {
    // Ignore storage failure: the subtitle still works.
  }
}

export function readLastTranscript(): LastTranscript | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SUBTITLE_LAST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastTranscript>;
    if (typeof parsed?.text !== 'string') return null;
    return {
      text: parsed.text,
      model: typeof parsed.model === 'string' ? parsed.model : 'base',
      cueCount: typeof parsed.cueCount === 'number' ? parsed.cueCount : 0,
      at: typeof parsed.at === 'number' ? parsed.at : 0,
    };
  } catch {
    return null;
  }
}

export function recordAccuracyScore(input: Omit<AccuracyScore, 'at'>): void {
  if (typeof window === 'undefined') return;
  const stats = readSubtitleStats();
  stats.scores = [...stats.scores, { ...input, at: Date.now() }].slice(-MAX_SCORES);
  writeStats(stats);
}

function wordsOf(text: string): string[] {
  return text
    .toLocaleLowerCase()
    .normalize('NFKC')
    .replace(/[’]/g, "'")
    .replace(/[^\p{L}\p{N}'\s]/gu, ' ')
    .split(/\s+/)
    .map((word) => word.replace(/^'+|'+$/g, ''))
    .filter(Boolean);
}

/** Score a transcript against the correct words the user typed. */
export function scoreTranscript(hypothesis: string, reference: string): TranscriptScore | null {
  const heard = wordsOf(hypothesis);
  const correct = wordsOf(reference);
  if (correct.length === 0) return null;

  const rows = correct.length + 1;
  const cols = heard.length + 1;
  const dp: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  for (let row = 1; row < rows; row += 1) dp[row][0] = row;
  for (let col = 1; col < cols; col += 1) dp[0][col] = col;
  for (let row = 1; row < rows; row += 1) {
    for (let col = 1; col < cols; col += 1) {
      if (correct[row - 1] === heard[col - 1]) {
        dp[row][col] = dp[row - 1][col - 1];
      } else {
        dp[row][col] = 1 + Math.min(dp[row - 1][col - 1], dp[row - 1][col], dp[row][col - 1]);
      }
    }
  }

  let substitutions = 0;
  let deletions = 0;
  let insertions = 0;
  let row = correct.length;
  let col = heard.length;
  while (row > 0 || col > 0) {
    if (row > 0 && col > 0 && correct[row - 1] === heard[col - 1]) {
      row -= 1;
      col -= 1;
    } else if (row > 0 && col > 0 && dp[row][col] === dp[row - 1][col - 1] + 1) {
      substitutions += 1;
      row -= 1;
      col -= 1;
    } else if (row > 0 && dp[row][col] === dp[row - 1][col] + 1) {
      deletions += 1;
      row -= 1;
    } else {
      insertions += 1;
      col -= 1;
    }
  }

  const errors = substitutions + deletions + insertions;
  const accuracy = Math.max(0, (1 - errors / correct.length) * 100);
  return {
    accuracy: Math.round(accuracy * 10) / 10,
    errors,
    substitutions,
    deletions,
    insertions,
    referenceWords: correct.length,
    hypothesisWords: heard.length,
  };
}

export interface SubtitleAccuracySummary {
  total: number;
  withWords: number;
  coveragePercent: number;
  noSubtitlePercent: number;
  averageSeconds: number;
}

export function subtitleAccuracySummary(stats: SubtitleStats): SubtitleAccuracySummary {
  const total = stats.runs.length;
  const withWords = stats.runs.filter((run) => run.ok && run.cueCount > 0).length;
  const totalSeconds = stats.runs.reduce((sum, run) => sum + run.seconds, 0);
  const coverage = total > 0 ? (withWords / total) * 100 : 0;
  return {
    total,
    withWords,
    coveragePercent: Math.round(coverage),
    noSubtitlePercent: total > 0 ? 100 - Math.round(coverage) : 0,
    averageSeconds: total > 0 ? Math.round((totalSeconds / total) * 10) / 10 : 0,
  };
}
