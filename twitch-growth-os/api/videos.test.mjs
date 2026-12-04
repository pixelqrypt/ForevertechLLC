import { describe, expect, it } from 'vitest';
import { cleanFileName, parseRange } from './videos.js';

describe('parseRange', () => {
  it('reads a normal byte range', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 });
  });

  it('clamps an end past the file and honours a suffix range', () => {
    expect(parseRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
  });

  it('ignores ranges it cannot serve, so the caller sends the whole file', () => {
    expect(parseRange(undefined, 1000)).toBeNull();
    expect(parseRange('bytes=abc', 1000)).toBeNull();
    expect(parseRange('bytes=1000-', 1000)).toBeNull();
    expect(parseRange('bytes=10-5', 1000)).toBeNull();
    expect(parseRange('bytes=-0', 1000)).toBeNull();
    expect(parseRange('bytes=0-10', 0)).toBeNull();
  });
});

describe('cleanFileName', () => {
  it('keeps a plain name and decodes the encoded header value', () => {
    expect(cleanFileName('episode%201.mp4')).toBe('episode 1.mp4');
  });

  it('drops directories so an upload cannot write outside the media folder', () => {
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('C:\\videos\\clip%20one.mov')).toBe('clip one.mov');
  });

  it('falls back to a name when nothing usable is left', () => {
    expect(cleanFileName('')).toBe('video.mp4');
    expect(cleanFileName('///')).toBe('video.mp4');
    expect(cleanFileName('\u0000\u0001')).toBe('video.mp4');
  });
});
