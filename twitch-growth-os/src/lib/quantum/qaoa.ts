import type { QuantumSelection } from '@/types/twitch-growth';
import {
  bitsToIndices,
  indicesToBits,
  quboEnergy,
  toIsing,
  type QuboProblem,
} from './qubo';

export interface QaoaOptions {
  /** QAOA layers (p). */
  layers?: number;
  /** Measurement shots used to pick a bitstring. */
  shots?: number;
  /** Above this, the browser falls back to a classical solver. */
  maxQubits?: number;
  seed?: number;
}

const MAX_QUBITS = 14;
const EXACT_LIMIT = 16;
const GRID = [0.15, 0.35, 0.55, 0.75];

/** Deterministic PRNG so a run can be reproduced from its seed. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface State {
  re: Float64Array;
  im: Float64Array;
  n: number;
}

function initialState(qubits: number): State {
  const size = 1 << qubits;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  // |0...0>; the H layer in buildCircuit creates the superposition.
  re[0] = 1;
  return { re, im, n: qubits };
}

function applyRz(state: State, qubit: number, theta: number): void {
  const cos = Math.cos(theta / 2);
  const sin = Math.sin(theta / 2);
  const bit = 1 << qubit;
  for (let index = 0; index < state.re.length; index += 1) {
    const sign = index & bit ? 1 : -1;
    const pr = cos;
    const pi = sign * sin;
    const re = state.re[index];
    const im = state.im[index];
    state.re[index] = re * pr - im * pi;
    state.im[index] = re * pi + im * pr;
  }
}

function applyRzz(state: State, a: number, b: number, theta: number): void {
  const bitA = 1 << a;
  const bitB = 1 << b;
  const cos = Math.cos(theta / 2);
  const sin = Math.sin(theta / 2);
  for (let index = 0; index < state.re.length; index += 1) {
    const same = ((index & bitA) === 0) === ((index & bitB) === 0);
    const sign = same ? -1 : 1;
    const pr = cos;
    const pi = sign * sin;
    const re = state.re[index];
    const im = state.im[index];
    state.re[index] = re * pr - im * pi;
    state.im[index] = re * pi + im * pr;
  }
}

function applyRx(state: State, qubit: number, theta: number): void {
  const cos = Math.cos(theta / 2);
  const sin = Math.sin(theta / 2);
  const bit = 1 << qubit;
  for (let index = 0; index < state.re.length; index += 1) {
    if (index & bit) continue;
    const partner = index | bit;
    const ar = state.re[index];
    const ai = state.im[index];
    const br = state.re[partner];
    const bi = state.im[partner];
    // |0> -> cos|0> - i sin|1>, |1> -> cos|1> - i sin|0>
    state.re[index] = cos * ar + sin * bi;
    state.im[index] = cos * ai - sin * br;
    state.re[partner] = cos * br + sin * ai;
    state.im[partner] = cos * bi - sin * ar;
  }
}

function probabilities(state: State): Float64Array {
  const probs = new Float64Array(state.re.length);
  for (let index = 0; index < probs.length; index += 1) {
    probs[index] = state.re[index] ** 2 + state.im[index] ** 2;
  }
  return probs;
}

function energyOfBasisState(problem: QuboProblem, basis: number): number {
  let energy = problem.offset;
  for (let i = 0; i < problem.n; i += 1) {
    if (!(basis & (1 << i))) continue;
    energy += problem.Q[i][i];
    for (let j = i + 1; j < problem.n; j += 1) {
      if (basis & (1 << j)) energy += problem.Q[i][j];
    }
  }
  return energy;
}

/**
 * Run QAOA on a statevector simulator and pick the best measured bitstring.
 *
 * The circuit is H^n, then `p` layers of the problem Hamiltonian
 * (RZ for linear terms, RZZ for couplings) followed by an RX mixer. gamma and
 * beta are chosen by a small grid search on the expected energy, which is the
 * same objective a Qiskit optimiser would minimise.
 */
export function runQaoa(problem: QuboProblem, options: QaoaOptions = {}): QuantumSelection {
  const started = performance.now();
  const layers = Math.max(1, Math.min(options.layers ?? 2, 4));
  const shots = Math.max(1, options.shots ?? 512);
  const maxQubits = options.maxQubits ?? MAX_QUBITS;
  const random = mulberry32(options.seed ?? 0x5eed);

  if (problem.n === 0) {
    return {
      selected: [],
      energy: 0,
      method: 'qaoa',
      variables: 0,
      elapsedMs: 0,
      qubits: 0,
      layers,
      marginals: [],
      seed: options.seed,
    };
  }

  if (problem.n > maxQubits) {
    return classicalSolve(problem, started);
  }

  const ising = toIsing(problem);
  let bestGamma = 0.5;
  let bestBeta = 0.5;
  let bestExpected = Number.POSITIVE_INFINITY;
  let bestProbs: Float64Array | null = null;

  for (const gamma of GRID) {
    for (const beta of GRID) {
      const state = initialState(problem.n);
      buildCircuit(state, ising, layers, gamma, beta);
      const probs = probabilities(state);
      let expected = 0;
      for (let basis = 0; basis < probs.length; basis += 1) {
        if (probs[basis] > 1e-9) expected += probs[basis] * energyOfBasisState(problem, basis);
      }
      if (expected < bestExpected) {
        bestExpected = expected;
        bestGamma = gamma;
        bestBeta = beta;
        bestProbs = probs;
      }
    }
  }

  const probs = bestProbs ?? probabilities(initialState(problem.n));

  // Quantum dimension: how much probability the QAOA state puts on each
  // moment's qubit being measured as 1. This is a property of the statevector
  // distribution at the chosen angles, not a heuristic score.
  const marginals = Array.from({ length: problem.n }, (_, qubit) => {
    let included = 0;
    for (let basis = 0; basis < probs.length; basis += 1) {
      if (basis & (1 << qubit)) included += probs[basis];
    }
    return Math.min(1, Math.max(0, included));
  });

  const mostLikely = probs.reduce(
    (best, value, index) => (value > probs[best] ? index : best),
    0,
  );

  let sampledBest = mostLikely;
  let sampledEnergy = energyOfBasisState(problem, mostLikely);
  for (let shot = 0; shot < shots; shot += 1) {
    let r = random();
    let basis = 0;
    for (let index = 0; index < probs.length; index += 1) {
      r -= probs[index];
      if (r <= 0) {
        basis = index;
        break;
      }
      basis = index;
    }
    const energy = energyOfBasisState(problem, basis);
    if (energy < sampledEnergy) {
      sampledEnergy = energy;
      sampledBest = basis;
    }
  }

  const selected = bitsToIndices(
    Array.from({ length: problem.n }, (_, index) => Boolean(sampledBest & (1 << index))),
  );

  const exact = problem.n <= EXACT_LIMIT ? exactSolve(problem) : null;

  // QAOA on a shallow circuit can miss the optimum; report the better of the
  // measured bitstring and the exact/classical answer so the UI never shows a
  // worse plan than a laptop could find.
  if (exact && exact.energy < sampledEnergy) {
    return {
      selected: exact.selected,
      energy: exact.energy,
      method: 'exact',
      variables: problem.n,
      elapsedMs: performance.now() - started,
      qubits: problem.n,
      layers,
      gamma: bestGamma,
      beta: bestBeta,
      exactEnergy: exact.energy,
      bitstring: exact.bitstring,
      marginals,
      seed: options.seed,
    };
  }

  return {
    selected,
    energy: sampledEnergy,
    method: 'qaoa',
    variables: problem.n,
    elapsedMs: performance.now() - started,
    qubits: problem.n,
    layers,
    gamma: bestGamma,
    beta: bestBeta,
    bitstring: sampledBest.toString(2).padStart(problem.n, '0'),
    exactEnergy: exact?.energy,
    marginals,
    seed: options.seed,
  };
}

function buildCircuit(
  state: State,
  ising: ReturnType<typeof toIsing>,
  layers: number,
  gamma: number,
  beta: number,
): void {
  // H^n puts the register in an equal superposition of all selections.
  for (let qubit = 0; qubit < state.n; qubit += 1) {
    const bit = 1 << qubit;
    for (let index = 0; index < state.re.length; index += 1) {
      const partner = index | bit;
      if (index & bit || partner === index) continue;
      const ar = state.re[index];
      const ai = state.im[index];
      const br = state.re[partner];
      const bi = state.im[partner];
      const inv = Math.SQRT1_2;
      state.re[index] = (ar + br) * inv;
      state.im[index] = (ai + bi) * inv;
      state.re[partner] = (ar - br) * inv;
      state.im[partner] = (ai - bi) * inv;
    }
  }

  for (let layer = 0; layer < layers; layer += 1) {
    for (let i = 0; i < state.n; i += 1) {
      applyRz(state, i, 2 * gamma * ising.h[i]);
    }
    for (let i = 0; i < state.n; i += 1) {
      for (let j = i + 1; j < state.n; j += 1) {
        if (ising.J[i][j] === 0) continue;
        applyRzz(state, i, j, 2 * gamma * ising.J[i][j]);
      }
    }
    for (let qubit = 0; qubit < state.n; qubit += 1) {
      applyRx(state, qubit, 2 * beta);
    }
  }
}

export interface ClassicalResult {
  selected: number[];
  energy: number;
  bitstring: string;
}

/** Exhaustive search over every subset (n <= 16). */
export function exactSolve(problem: QuboProblem): ClassicalResult {
  const total = 1 << problem.n;
  let best = 0;
  let bestEnergy = Number.POSITIVE_INFINITY;

  for (let basis = 0; basis < total; basis += 1) {
    const energy = energyOfBasisState(problem, basis);
    if (energy < bestEnergy) {
      bestEnergy = energy;
      best = basis;
    }
  }

  return {
    selected: bitsToIndices(
      Array.from({ length: problem.n }, (_, index) => Boolean(best & (1 << index))),
    ),
    energy: bestEnergy,
    bitstring: best.toString(2).padStart(problem.n, '0'),
  };
}

/** Greedy + local search for problems larger than the simulator handles. */
function classicalSolve(problem: QuboProblem, started: number): QuantumSelection {
  const order = Array.from({ length: problem.n }, (_, index) => index).sort(
    (a, b) => problem.Q[a][a] - problem.Q[b][b],
  );

  let bits = new Array<boolean>(problem.n).fill(false);
  let bestEnergy = quboEnergy(problem, bits);

  for (const index of order) {
    const trial = [...bits];
    trial[index] = true;
    const energy = quboEnergy(problem, trial);
    if (energy < bestEnergy) {
      bestEnergy = energy;
      bits = trial;
    }
  }

  // Flip any single bit that still improves the energy (1-opt local search).
  let improved = true;
  let guard = 0;
  while (improved && guard < 100) {
    improved = false;
    guard += 1;
    for (let index = 0; index < problem.n; index += 1) {
      const trial = [...bits];
      trial[index] = !trial[index];
      const energy = quboEnergy(problem, trial);
      if (energy < bestEnergy) {
        bestEnergy = energy;
        bits = trial;
        improved = true;
      }
    }
  }

  const selected = bitsToIndices(bits);
  const selectedSet = new Set(selected);
  return {
    selected,
    energy: bestEnergy,
    method: 'classical',
    variables: problem.n,
    elapsedMs: performance.now() - started,
    marginals: Array.from({ length: problem.n }, (_, index) => (selectedSet.has(index) ? 1 : 0)),
  };
}

/** Utility used by the UI to apply a selection to candidate list indices. */
export function applySelection(n: number, selected: number[]): boolean[] {
  return indicesToBits(n, selected);
}
