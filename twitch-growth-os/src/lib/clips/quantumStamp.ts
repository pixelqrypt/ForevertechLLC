import type { ClipPlan } from '@/types/twitch-growth';

/**
 * Readable record of how the quantum pass scored and chose a clip's moments.
 * It is plain JSON so a viewer, a spreadsheet or a script can check it.
 */
export function quantumCertificate(plan: ClipPlan) {
  const stamp = plan.quantum;
  return {
    format: 'pixelclip-quantum-stamp',
    version: 1,
    clip: {
      id: plan.id,
      title: plan.title,
      compound: plan.compound,
      durationS: plan.durationS,
      momentIds: plan.momentIds,
      segments: plan.segments.map((segment, index) => ({
        startMs: segment.startMs,
        endMs: segment.endMs,
        momentId: segment.momentId,
        quantumScore: stamp?.segmentScores[index] ?? null,
      })),
    },
    quantum: stamp
      ? {
          score: stamp.score,
          segmentScores: stamp.segmentScores,
          method: stamp.method,
          variables: stamp.variables,
          qubits: stamp.qubits ?? null,
          layers: stamp.layers ?? null,
          gamma: stamp.gamma ?? null,
          beta: stamp.beta ?? null,
          energy: stamp.energy,
          exactEnergy: stamp.exactEnergy ?? null,
          bitstring: stamp.bitstring ?? null,
          fingerprint: stamp.fingerprint,
          stampedAt: stamp.stampedAt,
        }
      : null,
    note:
      'Quantum score is the QAOA inclusion probability P(bit = 1) for this clip’s moment(s) in the session QUBO. It is a browser statevector simulation, not an IBM hardware run and not a forecast of views.',
  };
}

export function quantumCertificateJson(plan: ClipPlan): string {
  return JSON.stringify(quantumCertificate(plan), null, 2);
}
