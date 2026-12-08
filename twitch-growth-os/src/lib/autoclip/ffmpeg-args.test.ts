import { describe, expect, it } from 'vitest';
import { buildClipArgs } from './ffmpeg';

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
});
