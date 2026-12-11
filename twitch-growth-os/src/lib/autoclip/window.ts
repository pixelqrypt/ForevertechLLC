/**
 * Pick the best clips inside a chosen slice of the recording.
 *
 * A long stream holds more good moments than a day of posting can take, so the
 * user points at a slice — "12 clips inside this hour" — and the picker answers
 * with the strongest moments inside it. It is the same question the Clip Studio
 * asks: choose at most N moments, never two that overlap, strongest first. The
 * QUBO/QAOA solver answers it, and the panel names which solver ran.
 *
 * The slice is read by each moment's start: a moment that starts inside the
 * slice is a candidate, and the clip it produces may end a few seconds later.
 */
import { buildQubo } from '@/lib/quantum/qubo';
import { runQaoa } from '@/lib/quantum/qaoa';
import type { AutoClipCandidate } from './types';

export interface WindowRange {
  startMs: number;
  endMs: number;
  /** Most clips to pick. */
  count: number;
}

export interface WindowPick {
  ids: string[];
  /** Moments that start inside the window. */
  inWindow: number;
  /** How many clips were asked for. */
  count: number;
  /** The solver that answered, in words. */
  method: string;
  note: string;
}

/** Moments whose start sits inside the window. */
export function inWindow(candidates: AutoClipCandidate[], range: WindowRange): AutoClipCandidate[] {
  const start = Math.min(range.startMs, range.endMs);
  const end = Math.max(range.startMs, range.endMs);
  return candidates.filter((candidate) => candidate.startMs >= start && candidate.startMs < end);
}

/**
 * The best `count` moments inside the window, in stream order.
 *
 * With no cap to hit, every moment inside the window is kept: a window is a
 * filter, and only the count makes it a choice.
 */
export function pickInWindow(
  candidates: AutoClipCandidate[],
  range: WindowRange,
): WindowPick {
  const count = Math.max(1, Math.min(48, Math.round(range.count) || 1));
  const inside = inWindow(candidates, range).sort((left, right) => left.startMs - right.startMs);

  if (inside.length === 0) {
    return {
      ids: [],
      inWindow: 0,
      count,
      method: 'none',
      note: 'No found moment starts inside this window. Move the bar, or run detection again.',
    };
  }

  if (inside.length <= count) {
    return {
      ids: inside.map((candidate) => candidate.id),
      inWindow: inside.length,
      count,
      method: 'none',
      note: `All ${inside.length} moment${inside.length === 1 ? '' : 's'} inside the window fit — nothing had to be dropped.`,
    };
  }

  const problem = buildQubo(
    inside.map((candidate) => ({
      id: candidate.id,
      startMs: candidate.startMs,
      endMs: candidate.endMs,
      weight: Math.max(1, candidate.score),
    })),
    { maxClips: count },
  );
  const solution = runQaoa(problem, { layers: 2, shots: 256 });
  const selected = solution.selected
    .map((index) => inside[index])
    .filter((candidate): candidate is AutoClipCandidate => Boolean(candidate))
    .slice(0, count);

  const picked =
    selected.length > 0
      ? selected
      : [...inside].sort((left, right) => right.score - left.score).slice(0, count);

  const method =
    solution.method === 'qaoa'
      ? `QAOA · ${solution.qubits} qubits · p=${solution.layers}`
      : solution.method === 'exact'
        ? 'exact search'
        : 'classical search';

  return {
    ids: picked
      .slice()
      .sort((left, right) => left.startMs - right.startMs)
      .map((candidate) => candidate.id),
    inWindow: inside.length,
    count,
    method,
    note:
      selected.length > 0
        ? `Picked ${picked.length} of ${inside.length} moments inside the window. Solved with ${method}.`
        : `Picked ${picked.length} of ${inside.length} by score — the solver found no better set.`,
  };
}
