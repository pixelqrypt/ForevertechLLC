/**
 * Clip selection as a QUBO (quadratic unconstrained binary optimisation).
 *
 * The selection problem is: choose a set of candidate moments to clip, at most
 * `maxClips`, never two clips that overlap in time, preferring high-signal
 * moments, and (optionally) pairing moments that sit next to each other so
 * they can be woven into one compound clip.
 *
 * QUBO energies are what QAOA minimises, so the same matrix is used by the
 * browser simulator and by the OpenQASM export that runs on IBM hardware.
 */

export interface QuboCandidate {
  id: string;
  startMs: number;
  endMs: number;
  /** Higher is better; derived from the signal score. */
  weight: number;
}

export interface QuboOptions {
  /** How many clips the operator wants out of this session. */
  maxClips?: number;
  /** Penalty multiplier for overlapping clips. */
  overlapPenalty?: number;
  /** Reward multiplier for adjacent moments (compound-clip pairing). */
  adjacencyBonus?: number;
  /** Two moments closer than this can be woven into one compound clip. */
  compoundGapMs?: number;
}

export interface QuboProblem {
  n: number;
  /** Upper-triangular matrix; Q[i][j] with i <= j. */
  Q: number[][];
  /** Constant term of the objective. */
  offset: number;
  labels: string[];
  maxClips: number;
}

export function buildQubo(
  candidates: QuboCandidate[],
  options: QuboOptions = {},
): QuboProblem {
  const n = candidates.length;
  const maxClips = Math.max(1, Math.min(options.maxClips ?? Math.min(4, n || 1), n || 1));
  const weights = candidates.map((candidate) => Math.max(0, candidate.weight));
  const maxWeight = Math.max(1, ...weights);

  const overlapPenalty = (options.overlapPenalty ?? 10) * maxWeight;
  const adjacencyBonus = (options.adjacencyBonus ?? 0.15) * maxWeight;
  const compoundGapMs = options.compoundGapMs ?? 45_000;

  // Budget pressure. Without it the cheapest solution is "select everything".
  const budgetPenalty = n <= maxClips ? 0 : 1.2 * maxWeight;

  const Q: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));

  for (let i = 0; i < n; i += 1) {
    // -w_i  +  mu * (1 - 2k)   [from mu * (sum x - k)^2]
    Q[i][i] = -weights[i] + budgetPenalty * (1 - 2 * maxClips);

    for (let j = i + 1; j < n; j += 1) {
      const a = candidates[i];
      const b = candidates[j];
      const overlaps = a.startMs < b.endMs && b.startMs < a.endMs;
      const gap = Math.max(0, Math.max(a.startMs, b.startMs) - Math.min(a.endMs, b.endMs));
      const adjacent = !overlaps && gap <= compoundGapMs;

      let value = 2 * budgetPenalty;
      if (overlaps) value += overlapPenalty;
      if (adjacent) value -= adjacencyBonus;
      Q[i][j] = value;
    }
  }

  return {
    n,
    Q,
    offset: budgetPenalty * maxClips * maxClips,
    labels: candidates.map((candidate) => candidate.id),
    maxClips,
  };
}

/** Energy of a specific selection, including the constant offset. */
export function quboEnergy(problem: QuboProblem, bits: boolean[]): number {
  let energy = problem.offset;
  for (let i = 0; i < problem.n; i += 1) {
    if (!bits[i]) continue;
    energy += problem.Q[i][i];
    for (let j = i + 1; j < problem.n; j += 1) {
      if (bits[j]) energy += problem.Q[i][j];
    }
  }
  return energy;
}

export function bitsToIndices(bits: boolean[]): number[] {
  const indices: number[] = [];
  bits.forEach((bit, index) => {
    if (bit) indices.push(index);
  });
  return indices;
}

export function indicesToBits(n: number, indices: number[]): boolean[] {
  const bits = new Array<boolean>(n).fill(false);
  for (const index of indices) {
    if (index >= 0 && index < n) bits[index] = true;
  }
  return bits;
}

export interface IsingForm {
  /** Linear fields h_i in H = const + sum h_i Z_i + sum J_ij Z_i Z_j + offset. */
  h: number[];
  /** Couplings J_ij (i < j). */
  J: number[][];
  /** Constant term contributed by the QUBO/Ising transform. */
  constant: number;
}

/**
 * Convert QUBO to Ising with x_i = (1 - z_i) / 2, z_i in {+1, -1}.
 *
 * x_i x_j = (1 - z_i - z_j + z_i z_j) / 4
 * x_i     = (1 - z_i) / 2
 */
export function toIsing(problem: QuboProblem): IsingForm {
  const { n, Q, offset } = problem;
  const h = new Array<number>(n).fill(0);
  const J: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  let constant = offset;

  for (let i = 0; i < n; i += 1) {
    constant += Q[i][i] / 2;
    h[i] -= Q[i][i] / 2;
  }

  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const q = Q[i][j];
      if (q === 0) continue;
      constant += q / 4;
      h[i] -= q / 4;
      h[j] -= q / 4;
      J[i][j] += q / 4;
    }
  }

  return { h, J, constant };
}

/** Plain JSON form for handing the problem to Qiskit on the user's machine. */
export function toQiskitJson(problem: QuboProblem): string {
  return JSON.stringify(
    {
      format: 'qubo',
      variables: problem.n,
      max_clips: problem.maxClips,
      offset: problem.offset,
      labels: problem.labels,
      Q: problem.Q.map((row, i) => row.slice(i).map((value, offsetIndex) => [i, i + offsetIndex, value])).flat(),
      variable_order: problem.labels,
      note: 'Minimise x^T Q x + offset. Send to Qiskit OptimizedSV / QAOA or any QUBO solver.',
    },
    null,
    2,
  );
}
