import { describe, expect, it } from 'vitest';
import type { ChatMessage } from '@/types/twitch-growth';
import { analyzeChat } from '@/lib/signals/analyze';
import { solveMomentSet } from '@/lib/quantum/dimension';
import { planClips, plansToMarkdown } from './compose';
import { quantumCertificate, quantumCertificateJson } from './quantumStamp';

function message(offsetMs: number, user: string, text: string): ChatMessage {
  return {
    id: `${user}-${offsetMs}`,
    at: offsetMs,
    offsetMs,
    user,
    text,
    emotes: [],
    isMod: false,
    isSub: false,
    color: null,
  };
}

function reportWithSpike() {
  const messages: ChatMessage[] = [];
  for (let offset = 0; offset < 120_000; offset += 5_000) {
    messages.push(message(offset, `steady${offset}`, 'hello stream'));
  }
  for (let index = 0; index < 12; index += 1) {
    messages.push(message(125_000 + index * 100, `burst${index}`, 'KEKW that was insane LUL'));
  }
  return analyzeChat(messages, { bucketMs: 5_000, clipSeconds: 30, zThreshold: 2.5 });
}

describe('quantum dimension and clip stamps', () => {
  it('scores each detected moment and the session with the QAOA pass', () => {
    const report = reportWithSpike();
    expect(report.moments.length).toBeGreaterThan(0);
    expect(report.quantum.variables).toBe(report.moments.length);
    expect(report.quantum.selectedIds.length).toBeLessThanOrEqual(report.moments.length);
    for (const moment of report.moments) {
      expect(moment.quantumScore).toBeGreaterThanOrEqual(0);
      expect(moment.quantumScore).toBeLessThanOrEqual(1);
      expect(typeof moment.quantumSelected).toBe('boolean');
    }
  });

  it('stamps every clip plan and writes a readable certificate', () => {
    const report = reportWithSpike();
    const { selection } = solveMomentSet(report.moments, { maxClips: 2 });
    const plans = planClips(report, selection, { channel: 'xqc' });
    expect(plans.length).toBeGreaterThan(0);

    const plan = plans[0];
    expect(plan.quantum).not.toBeNull();
    expect(plan.quantum?.score).toBeGreaterThanOrEqual(0);
    expect(plan.quantum?.score).toBeLessThanOrEqual(1);
    expect(plan.quantum?.segmentScores).toHaveLength(plan.segments.length);
    expect(plan.quantum?.fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(plan.quantum?.variables).toBe(report.moments.length);

    const certificate = quantumCertificate(plan);
    expect(certificate.format).toBe('pixelclip-quantum-stamp');
    expect(certificate.clip.id).toBe(plan.id);
    expect(certificate.quantum?.fingerprint).toBe(plan.quantum?.fingerprint);
    expect(certificate.note).toMatch(/not a forecast/i);
    expect(JSON.parse(quantumCertificateJson(plan)).format).toBe('pixelclip-quantum-stamp');
    expect(plansToMarkdown(plans, { channel: 'xqc' })).toContain('Quantum stamp:');
  });
});
