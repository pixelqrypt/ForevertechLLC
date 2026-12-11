import { describe, expect, it } from 'vitest';
import { cuesFromChunks, cuesToSrt } from './transcribe';

describe('transcription helpers', () => {
  it('turns whisper chunks into timed cues', () => {
    const cues = cuesFromChunks([
      { timestamp: [0, 2.5], text: ' we are so back' },
      { timestamp: [2.5, 5], text: ' the chat lost it ' },
      { timestamp: [5, 6], text: '   ' },
    ]);
    expect(cues).toEqual([
      { startMs: 0, endMs: 2500, text: 'we are so back' },
      { startMs: 2500, endMs: 5000, text: 'the chat lost it' },
    ]);
  });

  it('places a chunk without a time after the one before it', () => {
    const cues = cuesFromChunks([
      { timestamp: [3, 4], text: 'first' },
      { text: 'no time here' },
    ]);
    expect(cues[1].startMs).toBe(4000);
    expect(cues[1].endMs).toBe(6000);
  });

  it('writes .srt text with the times the parser expects', () => {
    const srt = cuesToSrt([
      { startMs: 62_500, endMs: 66_000, text: 'we are so back' },
      { startMs: 3_600_000, endMs: 3_601_250, text: 'an hour in' },
    ]);
    expect(srt).toContain('00:01:02,500 --> 00:01:06,000');
    expect(srt).toContain('01:00:00,000 --> 01:00:01,250');
    expect(srt.split('\n\n')).toHaveLength(2);
  });
});
