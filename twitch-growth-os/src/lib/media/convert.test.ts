import { describe, expect, it } from 'vitest';
import { buildConvertArgs, looksLikeMp4 } from './convert';

describe('convertToMp4 arguments', () => {
  it('encodes H.264/AAC with faststart and yuv420p', () => {
    const args = buildConvertArgs('in.bin', 'out.mp4');
    expect(args[args.length - 1]).toBe('out.mp4');
    expect(args).toContain('libx264');
    expect(args).toContain('aac');
    expect(args).toContain('yuv420p');
    expect(args).toContain('+faststart');
  });

  it('keeps audio when the source has it and tolerates silent video', () => {
    const args = buildConvertArgs('in.bin', 'out.mp4');
    expect(args).toContain('0:a?');
    expect(args).toContain('0:v:0');
  });
});

describe('looksLikeMp4', () => {
  it('accepts an MP4 by type or extension', () => {
    expect(looksLikeMp4({ name: 'clip.mp4', type: '' })).toBe(true);
    expect(looksLikeMp4({ name: 'clip', type: 'video/mp4' })).toBe(true);
    expect(looksLikeMp4({ name: 'clip.MP4', type: '' })).toBe(true);
  });

  it('rejects other containers', () => {
    expect(looksLikeMp4({ name: 'clip.mov', type: 'video/quicktime' })).toBe(false);
    expect(looksLikeMp4({ name: 'clip.webm', type: 'video/webm' })).toBe(false);
  });
});
