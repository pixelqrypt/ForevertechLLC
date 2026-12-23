import { describe, expect, it } from 'vitest';
import { buildQubo, quboEnergy, toIsing } from './qubo';
import { exactSolve, runQaoa } from './qaoa';
import { toQasm3 } from './qasm';

const candidates = [
  { id: 'a', startMs: 0, endMs: 30_000, weight: 5 },
  { id: 'b', startMs: 60_000, endMs: 90_000, weight: 4 },
  { id: 'c', startMs: 20_000, endMs: 50_000, weight: 3 },
  { id: 'd', startMs: 120_000, endMs: 150_000, weight: 2 },
];

describe('QUBO', () => {
  it('penalises overlapping selections', () => {
    const problem = buildQubo(candidates, { maxClips: 2 });
    const overlapEnergy = quboEnergy(problem, [true, false, true, false]);
    const disjointEnergy = quboEnergy(problem, [true, true, false, false]);
    expect(disjointEnergy).toBeLessThan(overlapEnergy);
  });

  it('respects the clip budget', () => {
    const problem = buildQubo(candidates, { maxClips: 1 });
    const one = quboEnergy(problem, [true, false, false, false]);
    const two = quboEnergy(problem, [true, true, false, false]);
    expect(one).toBeLessThan(two);
  });

  it('converts to Ising without losing the optimum', () => {
    const problem = buildQubo(candidates, { maxClips: 2 });
    const ising = toIsing(problem);
    for (let basis = 0; basis < 1 << problem.n; basis += 1) {
      const bits = Array.from({ length: problem.n }, (_, i) => Boolean(basis & (1 << i)));
      let isingEnergy = ising.constant;
      for (let i = 0; i < problem.n; i += 1) {
        // z_i = +1 for an unselected variable, -1 for a selected one.
        isingEnergy += bits[i] ? -ising.h[i] : ising.h[i];
        for (let j = i + 1; j < problem.n; j += 1) {
          isingEnergy += bits[i] === bits[j] ? ising.J[i][j] : -ising.J[i][j];
        }
      }
      expect(isingEnergy).toBeCloseTo(quboEnergy(problem, bits), 6);
    }
  });
});

describe('solver', () => {
  it('finds the exact optimum for a small problem', () => {
    const problem = buildQubo(candidates, { maxClips: 2 });
    const exact = exactSolve(problem);
    expect(exact.selected.length).toBeLessThanOrEqual(2);
    expect(exact.selected).toContain(0);
    expect(exact.energy).toBeLessThanOrEqual(
      quboEnergy(problem, [true, false, false, false]),
    );
  });

  it('never returns a worse plan than brute force', () => {
    const problem = buildQubo(candidates, { maxClips: 2 });
    const result = runQaoa(problem, { layers: 2, shots: 256, seed: 7 });
    const exact = exactSolve(problem);
    expect(result.energy).toBeCloseTo(exact.energy, 6);
    expect(result.selected.length).toBeLessThanOrEqual(2);
    expect(result.qubits).toBe(problem.n);
    expect(result.marginals).toHaveLength(problem.n);
    for (const marginal of result.marginals ?? []) {
      expect(marginal).toBeGreaterThanOrEqual(0);
      expect(marginal).toBeLessThanOrEqual(1);
    }
  });

  it('is reproducible for the same seed', () => {
    const problem = buildQubo(candidates, { maxClips: 2 });
    const first = runQaoa(problem, { layers: 2, shots: 128, seed: 11 });
    const second = runQaoa(problem, { layers: 2, shots: 128, seed: 11 });
    expect(first.selected).toEqual(second.selected);
  });

  it('handles an empty candidate list', () => {
    const result = runQaoa(buildQubo([], { maxClips: 1 }));
    expect(result.selected).toHaveLength(0);
    expect(result.variables).toBe(0);
  });
});

describe('OpenQASM export', () => {
  it('emits a valid-looking QASM 3 program with the right register size', () => {
    const problem = buildQubo(candidates, { maxClips: 2 });
    const qasm = toQasm3(problem, { layers: 2 });
    expect(qasm).toContain('OPENQASM 3.0;');
    expect(qasm).toContain('include "stdgates.inc";');
    expect(qasm).toContain('qubit[4] q;');
    expect(qasm).toContain('gate rzz(theta) a, b {');
    expect(qasm).toContain('c = measure q;');
    expect((qasm.match(/^h q\[/gm) ?? []).length).toBe(4);
  });
});
