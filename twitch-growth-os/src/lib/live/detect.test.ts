import { describe, expect, it } from 'vitest';
import { median, SpikeDetector } from './detect';

/** Feed `count` samples of `db` starting at `fromMs`, 200 ms apart. */
function feed(
  detector: SpikeDetector,
  db: number,
  count: number,
  fromMs: number,
): { at: number; moment: ReturnType<SpikeDetector['push']> }[] {
  const results: { at: number; moment: ReturnType<SpikeDetector['push']> }[] = [];
  for (let index = 0; index < count; index += 1) {
    const at = fromMs + index * 200;
    results.push({ at, moment: detector.push(db, at) });
  }
  return results;
}

describe('median', () => {
  it('handles odd, even and empty lists', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBe(0);
  });
});

describe('SpikeDetector', () => {
  it('ignores steady room noise', () => {
    const detector = new SpikeDetector();
    const results = feed(detector, -45, 100, 0);
    expect(results.every((entry) => entry.moment === null)).toBe(true);
    expect(detector.isOpen).toBe(false);
  });

  it('opens on a loud burst and closes after quiet', () => {
    const detector = new SpikeDetector();
    feed(detector, -45, 40, 0); // 8 s of quiet baseline
    feed(detector, -15, 25, 8_000); // 5 s of loud play
    const tail = feed(detector, -45, 25, 13_000); // back to quiet

    const moment = tail.map((entry) => entry.moment).find(Boolean);
    expect(moment).toBeTruthy();
    if (!moment) return;
    // Lead-in is kept before the loud start.
    expect(moment.startMs).toBe(0);
    expect(moment.endMs).toBeGreaterThan(14_000);
    expect(moment.peakDb).toBe(-15);
    expect(moment.baselineDb).toBeCloseTo(-45, 0);
  });

  it('needs the baseline before it will fire', () => {
    const detector = new SpikeDetector();
    const first = feed(detector, -10, 5, 0);
    expect(first.every((entry) => entry.moment === null)).toBe(true);
  });

  it('respects the cooldown between moments', () => {
    const detector = new SpikeDetector();
    feed(detector, -45, 40, 0);
    feed(detector, -15, 20, 8_000);
    const firstPass = feed(detector, -45, 20, 12_000);
    expect(firstPass.some((entry) => entry.moment)).toBe(true);

    // A second burst inside the cooldown must not produce another moment.
    feed(detector, -15, 20, 12_500);
    const secondPass = feed(detector, -45, 20, 16_500);
    expect(secondPass.some((entry) => entry.moment)).toBe(false);
  });

  it('caps a moment that never goes quiet', () => {
    const detector = new SpikeDetector({ maxMs: 10_000 });
    feed(detector, -45, 40, 0);
    const loud = feed(detector, -15, 80, 8_000); // 16 s of constant noise
    const moment = loud.map((entry) => entry.moment).find(Boolean);
    expect(moment).toBeTruthy();
    if (!moment) return;
    // The cap applies to the loud stretch; the 8 s lead-in sits in front of it.
    expect(moment.endMs - (moment.startMs + 8_000)).toBeLessThanOrEqual(10_000);
  });

  it('can be reset for a new capture', () => {
    const detector = new SpikeDetector();
    feed(detector, -45, 40, 0);
    feed(detector, -15, 20, 8_000);
    detector.reset();
    expect(detector.isOpen).toBe(false);
    expect(feed(detector, -15, 3, 20_000).every((entry) => entry.moment === null)).toBe(true);
  });
});
