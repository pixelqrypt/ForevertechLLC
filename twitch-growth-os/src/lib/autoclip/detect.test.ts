import { describe, expect, it } from 'vitest';
import { computeEnergyProfile, pickCandidates } from './detect';

const FRAME_MS = 250;

function burstProfile(frames: number, burstStart: number, burstFrames: number, base = 0.05): number[] {
  return Array.from({ length: frames }, (_, index) =>
    index >= burstStart && index < burstStart + burstFrames ? 1 : base,
  );
}

describe('computeEnergyProfile', () => {
  it('normalises RMS per frame against the loudest frame', () => {
    const sampleRate = 1000;
    const samples = new Float32Array(sampleRate * 2);
    samples.fill(0.1, 0, sampleRate);
    samples.fill(0.5, sampleRate, sampleRate * 2);

    const profile = computeEnergyProfile(samples, sampleRate, FRAME_MS);
    expect(profile).toHaveLength(8);
    expect(profile[0]).toBeCloseTo(0.2, 5);
    expect(profile[7]).toBeCloseTo(1, 5);
  });

  it('returns zeros for silence and an empty array for no samples', () => {
    expect(computeEnergyProfile(new Float32Array(0), 1000)).toEqual([]);
    const silent = computeEnergyProfile(new Float32Array(1000), 1000);
    expect(silent.length).toBeGreaterThan(0);
    expect(silent.every((value) => value === 0)).toBe(true);
  });

  it('guards against a zero sample rate', () => {
    expect(computeEnergyProfile(new Float32Array(10), 0)).toEqual([]);
  });
});

describe('pickCandidates', () => {
  const options = { count: 3, minSeconds: 1, maxSeconds: 2, totalMs: 10_000 };

  it('returns nothing for an empty profile', () => {
    expect(pickCandidates([], FRAME_MS, options)).toEqual([]);
  });

  it('finds the loud burst and ignores the quiet body', () => {
    // 40 frames = 10s, loud frames 8..11 (2s..3s).
    const profile = burstProfile(40, 8, 4);
    const [first] = pickCandidates(profile, FRAME_MS, options);

    expect(first).toBeDefined();
    expect(first.startMs).toBeLessThanOrEqual(2000);
    expect(first.endMs).toBeGreaterThanOrEqual(3000);
    expect(first.score).toBe(100);
  });

  it('keeps every score between 0 and 100 with the best at 100', () => {
    const profile = burstProfile(40, 8, 4);
    profile[30] = 0.6;
    const candidates = pickCandidates(profile, FRAME_MS, options);

    expect(candidates.length).toBeGreaterThan(0);
    expect(Math.max(...candidates.map((candidate) => candidate.score))).toBe(100);
    for (const candidate of candidates) {
      expect(candidate.score).toBeGreaterThanOrEqual(0);
      expect(candidate.score).toBeLessThanOrEqual(100);
    }
  });

  it('respects the requested length and count', () => {
    const profile = burstProfile(120, 40, 12);
    profile[90] = 0.8;
    const candidates = pickCandidates(profile, FRAME_MS, {
      ...options,
      count: 1,
      totalMs: 30_000,
    });

    expect(candidates).toHaveLength(1);
    const seconds = (candidates[0].endMs - candidates[0].startMs) / 1000;
    expect(seconds).toBeGreaterThanOrEqual(1);
    expect(seconds).toBeLessThanOrEqual(2);
  });

  it('does not return overlapping clips', () => {
    const profile = burstProfile(80, 20, 16);
    const candidates = pickCandidates(profile, FRAME_MS, { ...options, count: 4 });

    for (let left = 0; left < candidates.length; left += 1) {
      for (let right = left + 1; right < candidates.length; right += 1) {
        const a = candidates[left];
        const b = candidates[right];
        const overlap = Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs);
        const shorter = Math.min(a.endMs - a.startMs, b.endMs - b.startMs);
        expect(overlap).toBeLessThanOrEqual(shorter * 0.2 + 1);
      }
    }
  });

  it('sorts by start time and gives stable ids', () => {
    const profile = burstProfile(80, 20, 8);
    profile[50] = 0.9;
    const candidates = pickCandidates(profile, FRAME_MS, { ...options, count: 3 });
    const starts = candidates.map((candidate) => candidate.startMs);

    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
    expect(candidates[0].id).toBe(`auto-${candidates[0].startMs}-${candidates[0].endMs}`);
  });

  it('states a loudness reason without claiming to understand the audio', () => {
    const candidates = pickCandidates(burstProfile(40, 8, 4), FRAME_MS, options);
    expect(candidates[0].reason).toMatch(/^Sustained loudness \(\d\.\d{2} of peak\) · \d+s$/);
  });

  it('returns nothing when the requested count is zero', () => {
    expect(pickCandidates(burstProfile(40, 8, 4), FRAME_MS, { ...options, count: 0 })).toEqual([]);
  });
});
