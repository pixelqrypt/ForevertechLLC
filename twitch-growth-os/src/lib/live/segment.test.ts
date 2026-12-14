import { describe, expect, it } from 'vitest';
import { clipOffsets, elapsedLabel, segmentBytes, shouldRotate } from './segment';

describe('clipOffsets', () => {
  it('keeps the recorded lead-in', () => {
    const offsets = clipOffsets(1_000, { startMs: 30_000, endMs: 45_000 }, 30_000);
    expect(offsets.startMs).toBe(29_000);
    expect(offsets.endMs).toBe(44_000);
  });

  it('trims the front when the window is longer than the limit', () => {
    const offsets = clipOffsets(1_000, { startMs: 5_000, endMs: 45_000 }, 30_000);
    expect(offsets.startMs).toBe(14_000);
    expect(offsets.endMs).toBe(44_000);
  });

  it('starts at the segment when the moment predates it', () => {
    const offsets = clipOffsets(20_000, { startMs: 5_000, endMs: 26_000 }, 30_000);
    expect(offsets.startMs).toBe(0);
    expect(offsets.endMs).toBe(6_000);
  });

  it('never returns a window shorter than three seconds', () => {
    const offsets = clipOffsets(0, { startMs: 10_000, endMs: 10_200 }, 30_000);
    expect(offsets.endMs - offsets.startMs).toBe(3_000);
    expect(offsets.startMs).toBe(7_200);
  });

  it('ignores an end before the segment start', () => {
    const offsets = clipOffsets(50_000, { startMs: 10_000, endMs: 20_000 }, 30_000);
    expect(offsets.startMs).toBe(0);
    expect(offsets.endMs).toBe(0);
  });
});

describe('shouldRotate', () => {
  const segment = { startMs: 1_000, endMs: 5_000, bytes: 100, hasHeader: true };

  it('forces rotation at the maximum age', () => {
    expect(shouldRotate(segment, 121_000, { maxAgeMs: 120_000, quietAfterMs: 60_000, quietForMs: 9_000 })).toBe(
      true,
    );
  });

  it('waits for quiet before rotating early', () => {
    expect(shouldRotate(segment, 71_000, { maxAgeMs: 120_000, quietAfterMs: 60_000, quietForMs: 1_000 })).toBe(
      false,
    );
    expect(shouldRotate(segment, 71_000, { maxAgeMs: 120_000, quietAfterMs: 60_000, quietForMs: 5_000 })).toBe(
      true,
    );
  });

  it('leaves a young segment alone', () => {
    expect(shouldRotate(segment, 20_000, { maxAgeMs: 120_000, quietAfterMs: 60_000, quietForMs: 9_000 })).toBe(
      false,
    );
  });
});

describe('segmentBytes and elapsedLabel', () => {
  it('sums chunk sizes', () => {
    const blob = (size: number) => new Blob([new Uint8Array(size)]);
    expect(segmentBytes([blob(3), blob(4)])).toBe(7);
    expect(segmentBytes([])).toBe(0);
  });

  it('formats elapsed time', () => {
    expect(elapsedLabel(0)).toBe('0:00');
    expect(elapsedLabel(62_000)).toBe('1:02');
    expect(elapsedLabel(3_600_000)).toBe('60:00');
  });
});
