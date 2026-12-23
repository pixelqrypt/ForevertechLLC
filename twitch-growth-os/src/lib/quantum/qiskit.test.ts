import { describe, expect, it } from 'vitest';
import { buildQubo } from './qubo';
import { toQiskitScript } from './qiskit';

describe('toQiskitScript', () => {
  it('embeds the QASM circuit, QUBO and IBM runtime runner', () => {
    const problem = buildQubo(
      [
        { id: 'moment-a', startMs: 0, endMs: 20_000, weight: 3 },
        { id: 'moment-b', startMs: 30_000, endMs: 50_000, weight: 2 },
      ],
      { maxClips: 1 },
    );
    const script = toQiskitScript(problem, { layers: 2, shots: 512 });
    expect(script).toContain('OPENQASM 3.0;');
    expect(script).toContain('qubit[2] q;');
    expect(script).toContain('"moment-a"');
    expect(script).toContain('QISKIT_IBM_TOKEN');
    expect(script).toContain('qiskit_ibm_runtime');
    expect(script).toContain('SamplerV2');
    expect(script).toContain('DEFAULT_SHOTS = 512');
    expect(script).toContain('"Q"');
  });
});
