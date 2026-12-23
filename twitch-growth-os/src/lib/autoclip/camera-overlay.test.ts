import { describe, expect, it } from 'vitest';
import {
  cameraOverlayBox,
  cameraSourceLabel,
  isCameraLayout,
} from './camera-overlay';

describe('cameraOverlayBox', () => {
  it('puts a square and a circle in the top-right corner at the same size', () => {
    const square = cameraOverlayBox('square', 1080, 1920);
    const circle = cameraOverlayBox('circle', 1080, 1920);
    expect(square).toEqual(circle);
    expect(square.width).toBe(square.height);
    expect(square.width).toBe(324);
    expect(square.x + square.width).toBeLessThanOrEqual(1080);
    expect(square.x).toBeGreaterThan(1080 / 2);
    expect(square.y).toBeLessThan(1920 / 10);
  });

  it('keeps the Reel card at 9:16 and inside the frame', () => {
    for (const [width, height] of [
      [1080, 1920],
      [1280, 720],
      [1080, 1080],
    ] as const) {
      const box = cameraOverlayBox('reel', width, height);
      expect(box.height / box.width).toBeGreaterThan(1.7);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      expect(box.width % 2).toBe(0);
      expect(box.height % 2).toBe(0);
    }
  });
});

describe('camera layout values', () => {
  it('accepts only the four layout names', () => {
    expect(isCameraLayout('off')).toBe(true);
    expect(isCameraLayout('square')).toBe(true);
    expect(isCameraLayout('circle')).toBe(true);
    expect(isCameraLayout('reel')).toBe(true);
    expect(isCameraLayout('rounded')).toBe(false);
    expect(isCameraLayout(null)).toBe(false);
  });

  it('labels a photo and a camera clip in plain words', () => {
    expect(cameraSourceLabel(null)).toContain('No camera picture');
    expect(cameraSourceLabel(new Blob(['x'], { type: 'image/png' }))).toContain('Photo');
    expect(cameraSourceLabel(new Blob(['x'], { type: 'video/webm' }))).toContain('loops');
  });
});
