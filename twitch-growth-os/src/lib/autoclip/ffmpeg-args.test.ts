import { describe, expect, it } from 'vitest';
import { buildClipArgs, clipDimensions, renderTimeoutMs } from './ffmpeg';

const base = {
  startS: 12.5,
  durationS: 20,
  aspect: 'vertical' as const,
  hasCaptions: false,
  input: 'input.bin',
  output: 'clip.mp4',
};

describe('buildClipArgs', () => {
  it('cuts, reframes and keeps the original audio when no effect is chosen', () => {
    const args = buildClipArgs(base);
    expect(args.slice(0, 4)).toEqual(['-ss', '12.500', '-i', 'input.bin']);
    expect(args).toContain('-vf');
    expect(args.join(' ')).toContain('scale=1080:1920');
    expect(args).not.toContain('-filter_complex');
    expect(args[args.length - 1]).toBe('clip.mp4');
  });

  it('mixes a generated WAV under the clip again without dropping the video filter', () => {
    const args = buildClipArgs({
      ...base,
      sound: { file: 'effect.wav', volume: 0.8, atMs: 250 },
    });
    const joined = args.join(' ');
    expect(args).toContain('effect.wav');
    expect(args).toContain('-vf');
    expect(joined).toContain('-filter_complex');
    expect(joined).toContain('adelay=250|250');
    expect(joined).toContain('amix=inputs=2:duration=first');
    expect(args).toEqual(expect.arrayContaining(['-map', '0:v:0', '-map', '[aout]']));
    // The clip's length must still come from the clip, not from the effect.
    expect(args[args.indexOf('-t') + 1]).toBe('20.000');
  });

  it('clamps a silly volume instead of writing it into the command', () => {
    const loud = buildClipArgs({
      ...base,
      sound: { file: 'effect.wav', volume: 9, atMs: -40 },
    });
    expect(loud.join(' ')).toContain('volume=2.00');
    expect(loud.join(' ')).toContain('adelay=0|0');
  });

  it('puts the meme pass after the captions pass', () => {
    const args = buildClipArgs({ ...base, hasCaptions: true, hasMeme: true });
    const vf = args[args.indexOf('-vf') + 1];
    expect(vf.indexOf('subtitles=subs.ass')).toBeLessThan(vf.indexOf('subtitles=meme.ass'));
  });

  it('draws the site banner last, so a caption never covers it', () => {
    const args = buildClipArgs({ ...base, hasCaptions: true, hasMeme: true, hasBrand: true });
    const vf = args[args.indexOf('-vf') + 1];
    expect(vf).toContain('ass=banner.ass:fontsdir=/');
    expect(vf.indexOf('subtitles=meme.ass')).toBeLessThan(vf.indexOf('ass=banner.ass'));
  });

  it('overlays the logo as a second picture input with explicit maps', () => {
    const args = buildClipArgs({
      ...base,
      hasBrand: true,
      logo: { file: 'logo.png', width: 40, height: 41 },
    });
    const joined = args.join(' ');
    expect(joined).toContain('-loop 1 -i logo.png');
    expect(joined).not.toContain('-vf');
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toContain('[0:v]split=2[bg][fg]');
    // The address line is placed against this same box.
    expect(graph).toContain('[1:v]scale=40:41[lg]');
    // Top-left: the words are drawn right of the logo.
    expect(graph).toContain('[v1][lg]overlay=32:32[vout]');
    expect(args).toEqual(expect.arrayContaining(['-map', '[vout]']));
    expect(args).toContain('0:a?');
  });

  it('draws a circle camera with a shape mask and keeps it under the text and logo', () => {
    const args = buildClipArgs({
      ...base,
      hasCaptions: true,
      hasMeme: true,
      hasBrand: true,
      logo: { file: 'logo.png', width: 40, height: 41 },
      camera: {
        file: 'camera.webm',
        mask: 'camera-mask.png',
        layout: 'circle',
        isVideo: true,
        startS: 2,
      },
    });
    const joined = args.join(' ');
    expect(joined).toContain('-stream_loop -1 -ss 2.000 -i camera.webm');
    expect(joined).toContain('-loop 1 -i camera-mask.png');
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toContain('force_original_aspect_ratio=increase,crop=324:324');
    expect(graph).toContain('alphamerge');
    expect(graph.indexOf('alphamerge')).toBeLessThan(graph.indexOf('subtitles=subs.ass'));
    expect(graph.indexOf('subtitles=subs.ass')).toBeLessThan(graph.indexOf('subtitles=meme.ass'));
    expect(graph.indexOf('subtitles=meme.ass')).toBeLessThan(graph.indexOf('ass=banner.ass'));
    expect(graph.indexOf('ass=banner.ass')).toBeLessThan(graph.indexOf('[vbase][lg]overlay='));
    expect(args).toEqual(expect.arrayContaining(['-map', '[vout]', '-map', '0:a?']));
  });

  it('holds a square camera photo still and loops a Reel clip', () => {
    const photo = buildClipArgs({
      ...base,
      camera: { file: 'face.png', mask: 'mask.png', layout: 'square', isVideo: false },
    });
    expect(photo.join(' ')).toContain('-loop 1 -i face.png');
    expect(photo.join(' ')).not.toContain('-stream_loop');
    const reel = buildClipArgs({
      ...base,
      camera: { file: 'face.webm', mask: 'mask.png', layout: 'reel', isVideo: true },
    });
    const graph = reel[reel.indexOf('-filter_complex') + 1];
    expect(reel.join(' ')).toContain('-stream_loop -1 -i face.webm');
    // The Reel card is tall: crop is 9:16 inside the overlay box.
    expect(graph).toMatch(/crop=\d+:\d+,format=rgba/);
    expect(reel).toEqual(expect.arrayContaining(['-map', '[vout]']));
  });

  it('keeps the effect, the logo and both maps in one graph', () => {
    const args = buildClipArgs({
      ...base,
      hasBrand: true,
      logo: { file: 'logo.png' },
      sound: { file: 'effect.wav', volume: 0.8, atMs: 0 },
    });
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toContain('[2:v]scale=52:-2[lg]');
    expect(graph).toContain('adelay=0|0');
    expect(args).toEqual(expect.arrayContaining(['-map', '[vout]', '-map', '[aout]']));
  });

  it('fits the whole picture instead of cropping people off at the edges', () => {
    const args = buildClipArgs(base);
    const graph = args[args.indexOf('-vf') + 1];
    expect(graph).toContain('split=2[bg][fg]');
    expect(graph).toContain('force_original_aspect_ratio=decrease');
    expect(graph).toContain('overlay=(W-w)/2:(H-h)/2');
    expect(graph).toContain('boxblur=10:2');
  });

  it('still fills the frame and crops the edges when asked', () => {
    const args = buildClipArgs({ ...base, framing: 'fill' });
    const graph = args[args.indexOf('-vf') + 1];
    expect(graph).not.toContain('split=2');
    expect(graph).toContain('scale=1080:1920:force_original_aspect_ratio=increase');
    expect(graph).toContain('crop=1080:1920');
  });

  it('renders a live cut at 720x1280 and 30 fps so it finishes in a wasm encoder', () => {
    const args = buildClipArgs({ ...base, maxDimension: 1280, fps: 30 });
    const joined = args.join(' ');
    expect(joined).toContain('scale=720:1280');
    expect(joined).toContain('crop=720:1280');
    expect(args[args.indexOf('-r') + 1]).toBe('30');
  });

  it('keeps full resolution and the source frame rate when nothing is capped', () => {
    const args = buildClipArgs(base);
    expect(args.join(' ')).toContain('scale=1080:1920');
    expect(args).not.toContain('-r');
  });

  it('shrinks a landscape clip to 1280x720 without touching a square one', () => {
    expect(clipDimensions('landscape', 1280)).toEqual({ width: 1280, height: 720 });
    expect(clipDimensions('vertical', 1280)).toEqual({ width: 720, height: 1280 });
    expect(clipDimensions('square', 1280)).toEqual({ width: 1080, height: 1080 });
  });
});

describe('renderTimeoutMs', () => {
  it('gives a short clip minutes, not the two that used to abandon a working cut', () => {
    expect(renderTimeoutMs(13)).toBe(240_000);
    expect(renderTimeoutMs(20)).toBe(240_000);
  });

  it('grows with the clip so a long cut is not cut off early', () => {
    expect(renderTimeoutMs(30)).toBe(360_000);
    expect(renderTimeoutMs(30)).toBeGreaterThan(renderTimeoutMs(20));
  });

  it('stops growing at ten minutes, so a wedged engine cannot wait forever', () => {
    expect(renderTimeoutMs(45)).toBe(540_000);
    expect(renderTimeoutMs(600)).toBe(600_000);
  });
});
