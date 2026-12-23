import type { QuboProblem } from './qubo';
import { toQiskitJson } from './qubo';
import { toQasm3, type QasmOptions } from './qasm';

export interface QiskitScriptOptions extends QasmOptions {
  shots?: number;
}

/**
 * Build a standalone Qiskit script for this exact QUBO and QAOA circuit.
 *
 * The script runs locally with qiskit-aer, or on IBM Quantum when the runner
 * supplies their own API key (QISKIT_IBM_TOKEN) and instance CRN. The browser
 * never holds IBM credentials; it only writes the file for the operator.
 */
export function toQiskitScript(problem: QuboProblem, options: QiskitScriptOptions = {}): string {
  const qasm = toQasm3(problem, options);
  const qubo = toQiskitJson(problem);
  const shots = Math.max(1, Math.round(options.shots ?? 1024));

  return `#!/usr/bin/env python3
"""PixelClip clip-selection QAOA — Qiskit / IBM Quantum runner.

Install:
    pip install qiskit qiskit-ibm-runtime
    pip install qiskit-aer            # only for the local simulator

Run locally:
    python pixelclip-qaoa.py --backend aer_simulator --shots ${shots}

Run on IBM Quantum:
    export QISKIT_IBM_TOKEN="<your IBM Quantum API key>"
    export QISKIT_IBM_INSTANCE="crn:v1:bluemix:public:quantum-computing:..."
    python pixelclip-qaoa.py --backend <backend name> --shots ${shots}

The QUBO has ${problem.n} variable(s), max clips ${problem.maxClips}.
The script ranks the measured bitstrings by the same QUBO energy shown in PixelClip.
"""
import argparse
import json
import os

QASM = r"""${qasm}"""

QUBO = json.loads(r"""${qubo}""")

DEFAULT_SHOTS = ${shots}


def qubo_energy(bits, qubo):
    energy = float(qubo["offset"])
    for i, j, value in qubo["Q"]:
        if bits[i] and bits[j]:
            energy += float(value)
    return energy


def main():
    parser = argparse.ArgumentParser(description="Run PixelClip QAOA clip selection with Qiskit.")
    parser.add_argument("--backend", default="aer_simulator", help="aer_simulator (local), or an IBM Quantum backend name")
    parser.add_argument("--shots", type=int, default=DEFAULT_SHOTS)
    parser.add_argument("--token", default=os.environ.get("QISKIT_IBM_TOKEN", ""), help="IBM Quantum API key, or set QISKIT_IBM_TOKEN")
    parser.add_argument("--instance", default=os.environ.get("QISKIT_IBM_INSTANCE", ""), help="IBM Quantum instance CRN, or set QISKIT_IBM_INSTANCE")
    args = parser.parse_args()

    from qiskit import qasm3, transpile

    circuit = qasm3.loads(QASM)
    sampler = None

    if args.backend == "aer_simulator":
        from qiskit_aer import AerSimulator

        backend = AerSimulator()
    else:
        from qiskit_ibm_runtime import QiskitRuntimeService, SamplerV2

        if not args.token:
            raise SystemExit("Set QISKIT_IBM_TOKEN to your IBM Quantum API key, or use --backend aer_simulator.")
        service = QiskitRuntimeService(
            channel="ibm_quantum_platform",
            token=args.token,
            instance=args.instance or None,
        )
        backend = service.backend(args.backend)
        sampler = SamplerV2(mode=backend)

    compiled = transpile(circuit, backend, optimization_level=2)

    if sampler is not None:
        job = sampler.run([compiled], shots=args.shots)
        print(f"IBM Quantum job id: {job.job_id()}")
        counts = job.result()[0].data.c.get_counts()
    else:
        counts = backend.run(compiled, shots=args.shots).result().get_counts()

    # Qiskit returns classical bits as c[n-1]...c[0]; bit i maps to QUBO variable i.
    variables = int(QUBO["variables"])
    ranked = []
    seen = set()
    for key, hits in counts.items():
        clean = str(key).replace(" ", "")
        if clean in seen:
            continue
        seen.add(clean)
        bits = [clean[variables - 1 - index] == "1" for index in range(variables)]
        ranked.append((qubo_energy(bits, QUBO), int(hits), bits))

    if not ranked:
        raise SystemExit("No measurement counts came back from the backend.")

    ranked.sort(key=lambda row: row[0])
    labels = QUBO["variable_order"]
    best_energy, hits, best_bits = ranked[0]
    chosen = [labels[i] for i, bit in enumerate(best_bits) if bit]
    print(f"Best measured selection ({hits} shots): {chosen}")
    print(f"QUBO energy: {best_energy:.6f}")
    print("Top measured selections:")
    for energy, hits, bits in ranked[:5]:
        picks = [labels[i] for i, bit in enumerate(bits) if bit]
        print(f"  energy={energy:.6f}  shots={hits}  selection={picks}")


if __name__ == "__main__":
    main()
`;
}
