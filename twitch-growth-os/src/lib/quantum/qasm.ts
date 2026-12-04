import type { QuboProblem } from './qubo';
import { toIsing } from './qubo';

export interface QasmOptions {
  layers?: number;
  /** Named angles let the same circuit be re-optimised on hardware. */
  gamma?: number;
  beta?: number;
}

/**
 * Export the QAOA circuit as OpenQASM 3 so it can be run on IBM Quantum with
 * Qiskit, which sandboxes hardware behind credentials no static site can hold.
 *
 *   from qiskit import qasm3, transpile
 *   circuit = qasm3.loads(open("clip-selection.qasm").read())
 *   # transpile + submit to a backend / Sampler primitive
 *
 * `rzz` is declared explicitly so the file does not depend on the backend's
 * stdgates.inc containing it.
 */
export function toQasm3(problem: QuboProblem, options: QasmOptions = {}): string {
  const layers = Math.max(1, options.layers ?? 2);
  const gamma = options.gamma ?? 0.5;
  const beta = options.beta ?? 0.5;
  const ising = toIsing(problem);
  const { n } = problem;

  const lines: string[] = [
    'OPENQASM 3.0;',
    'include "stdgates.inc";',
    '',
    '// Twitch Growth OS — clip selection QAOA',
    `// variables: ${n}, max clips: ${problem.maxClips}, layers: ${layers}`,
    `// labels: ${problem.labels.join(', ') || '(none)'}`,
    '// QUBO offset (add to the measured energy): ' + problem.offset.toFixed(6),
    '',
    'gate rzz(theta) a, b {',
    '  cx a, b;',
    '  rz(theta) b;',
    '  cx a, b;',
    '}',
    '',
    `qubit[${n}] q;`,
    `bit[${n}] c;`,
    '',
    '// Uniform superposition over every candidate selection.',
    ...Array.from({ length: n }, (_, i) => `h q[${i}];`),
    '',
  ];

  for (let layer = 0; layer < layers; layer += 1) {
    lines.push(`// ---- layer ${layer + 1} ----`);
    for (let i = 0; i < n; i += 1) {
      if (Math.abs(ising.h[i]) < 1e-12) continue;
      lines.push(`rz(${(2 * gamma * ising.h[i]).toFixed(9)}) q[${i}];`);
    }
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 1; j < n; j += 1) {
        if (Math.abs(ising.J[i][j]) < 1e-12) continue;
        lines.push(`rzz(${(2 * gamma * ising.J[i][j]).toFixed(9)}) q[${i}], q[${j}];`);
      }
    }
    for (let qubit = 0; qubit < n; qubit += 1) {
      lines.push(`rx(${(2 * beta).toFixed(9)}) q[${qubit}];`);
    }
    lines.push('');
  }

  lines.push('c = measure q;', '');

  return lines.join('\n');
}

/** Human-readable summary of the optimisation problem, for a PR or a note. */
export function describeProblem(problem: QuboProblem): string {
  const lines = [
    `QUBO with ${problem.n} binary variables (one per candidate moment).`,
    `Objective: minimise xᵀQx + ${problem.offset.toFixed(3)}.`,
    `Constraint: at most ${problem.maxClips} clips; overlapping picks are penalised.`,
  ];
  if (problem.n > 0) {
    const diagonal = problem.Q.map((row, index) => row[index]);
    const best = diagonal.reduce((min, value) => (value < min ? value : min), 0);
    lines.push(`Most attractive single pick has linear cost ${best.toFixed(3)}.`);
  }
  return lines.join('\n');
}
