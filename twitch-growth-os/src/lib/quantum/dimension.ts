/**
 * Quantum dimension for moments and clip plans.
 *
 * When Signals has found its moments, it builds a QUBO (one bit per moment)
 * and runs the QAOA statevector simulation on it. Every moment then carries a
 * quantum score: the probability that the QAOA state measures that moment's
 * bit as 1. Clip plans copy that score into a stamp together with the solver
 * details and a short checksum of the problem.
 *
 * This is simulated in the browser on a small register. It is one more ranking
 * signal for clip choice, not a prediction of views and not an IBM hardware job.
 */
import type { Moment, QuantumSelection } from '@/types/twitch-growth';
import { buildQubo, type QuboProblem } from './qubo';
import { runQaoa } from './qaoa';

export type QuantumMomentCandidate = Pick<
  Moment,
  'id' | 'startMs' | 'endMs' | 'score' | 'trendScore' | 'state'
>;

export interface QuantumDimensionOptions {
  maxClips?: number;
  compoundGapMs?: number;
  layers?: number;
  shots?: number;
  seed?: number;
}

const QUANTUM_SEED = 42;

/** Weight a moment for the selection QUBO; shared by Signals and Clip studio. */
export function momentWeight(
  moment: Pick<Moment, 'score' | 'trendScore' | 'state'>,
): number {
  const stateBoost = moment.state === 'hyped' || moment.state === 'curious' ? 0.15 : 0;
  return 1 + 4 * moment.score + moment.trendScore / 100 + stateBoost;
}

export function buildMomentQubo(
  moments: QuantumMomentCandidate[],
  options: QuantumDimensionOptions = {},
): QuboProblem {
  return buildQubo(
    moments.map((moment) => ({
      id: moment.id,
      startMs: moment.startMs,
      endMs: moment.endMs,
      weight: momentWeight(moment),
    })),
    {
      maxClips:
        options.maxClips ?? Math.min(3, Math.max(1, moments.length || 1)),
      compoundGapMs: options.compoundGapMs ?? 45_000,
    },
  );
}

export function solveMomentSet(
  moments: QuantumMomentCandidate[],
  options: QuantumDimensionOptions = {},
): { problem: QuboProblem; selection: QuantumSelection } {
  const problem = buildMomentQubo(moments, options);
  const selection = runQaoa(problem, {
    layers: options.layers ?? 2,
    shots: options.shots ?? 256,
    seed: options.seed ?? QUANTUM_SEED,
  });
  return { problem, selection };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Per-variable quantum score from a solver result, clamped to 0..1. */
export function quantumScoresFor(count: number, selection: QuantumSelection): number[] {
  const selected = new Set(selection.selected);
  return Array.from({ length: count }, (_, index) => {
    const marginal = selection.marginals?.[index];
    if (typeof marginal === 'number' && Number.isFinite(marginal)) return clamp01(marginal);
    return selected.has(index) ? 1 : 0;
  });
}

/** Short non-cryptographic checksum (FNV-1a) so two stamps can be compared. */
export function quantumFingerprint(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
