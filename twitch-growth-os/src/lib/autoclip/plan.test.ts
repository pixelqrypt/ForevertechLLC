import { describe, expect, it } from 'vitest';
import {
  buildJobs,
  buildMetadata,
  clipFileName,
  hookFromCaption,
  sceneTitleFromCaption,
  tagsFromCaption,
  timestampLabel,
  titleFromCaption,
} from './plan';
import type { AutoClipCandidate, Cue } from './types';

const candidate: AutoClipCandidate = {
  id: 'auto-1000-41000',
  startMs: 60_000,
  endMs: 90_000,
  score: 100,
  reason: 'Sustained loudness (0.91 of peak) · 30s',
};

const cues: Cue[] = [
  { startMs: 55_000, endMs: 62_000, text: 'we are so back' },
  { startMs: 62_000, endMs: 70_000, text: 'chat this is insane' },
];

describe('timestampLabel', () => {
  it('formats minutes and hours', () => {
    expect(timestampLabel(0)).toBe('0:00');
    expect(timestampLabel(62_000)).toBe('1:02');
    expect(timestampLabel(3_723_000)).toBe('1:02:03');
  });
});

describe('buildJobs', () => {
  it('takes the caption from transcript cues inside the window', () => {
    const [job] = buildJobs([candidate], cues);
    expect(job.caption).toContain('we are so back');
    expect(job.caption).toContain('chat this is insane');
    // The title is that scene in normal case, ready to post.
    expect(job.title).toBe('We are so back chat this is insane');
  });

  it('names the scene from the richest subtitle clause, not the first one', () => {
    const caption = 'So we are back. Chat this is the craziest clutch of the night, no way';
    expect(sceneTitleFromCaption(caption, 0)).toBe(
      'Chat this is the craziest clutch of the night',
    );
  });

  it('cuts a title on a word boundary', () => {
    const caption = 'The whole team rushed the point and nobody could stop them at all';
    const title = sceneTitleFromCaption(caption, 0, 30);
    expect(title.length).toBeLessThanOrEqual(31);
    expect(title.endsWith('…')).toBe(true);
  });

  it('takes a few meaningful words from the subtitles as tags', () => {
    expect(tagsFromCaption('chat this is the craziest clutch of the night')).toEqual([
      'craziest',
      'clutch',
      'night',
    ]);
  });

  it('never invents a caption when there is no transcript', () => {
    const [job] = buildJobs([candidate], []);
    expect(job.caption).toBe('');
    expect(job.title).toBe('Clip at 1:00');
    expect(job.score).toBe(100);
    expect(job.reason).toContain('loudness');
  });

  it('grows a one second moment to the shortest clip a platform takes', () => {
    const [job] = buildJobs([{ ...candidate, startMs: 60_000, endMs: 61_000 }], []);
    expect(job.endMs - job.startMs).toBe(3_000);
    expect(job.endMs).toBe(61_000);
  });

  it('truncates long titles on a word boundary', () => {
    const long = 'word '.repeat(40).trim();
    const title = titleFromCaption(long, 0, 30);
    expect(title.length).toBeLessThanOrEqual(31);
    expect(title.endsWith('…')).toBe(true);
  });
});

describe('buildMetadata', () => {
  it('credits the source and carries tags', () => {
    const [job] = buildJobs([candidate], cues);
    const meta = buildMetadata(job, { sourceTitle: 'Stream 42', channel: '#mychannel', tags: ['twitch'] });
    expect(meta.description).toContain('Clip from Stream 42 at 1:00.');
    expect(meta.tags).toEqual(expect.arrayContaining(['twitch', 'shorts', 'clips', 'mychannel']));
    expect(meta.privacy).toBe('public');
    expect(meta.categoryId).toBe('20');
  });
});

describe('hookFromCaption', () => {
  it('takes the first words as the title line', () => {
    expect(hookFromCaption('clip this moment right now, it is insane')).toBe(
      'CLIP THIS MOMENT RIGHT NOW',
    );
  });

  it('writes nothing when no words were heard', () => {
    expect(hookFromCaption('   ')).toBe('');
  });

  it('stops at the length limit', () => {
    expect(hookFromCaption('this is a very long sentence that keeps going', 20)).toBe(
      'THIS IS A VERY LONG',
    );
  });
});

describe('clipFileName', () => {
  it('is stable and readable', () => {
    expect(clipFileName(candidate, 0)).toBe('clip-01-1m0s.mp4');
    expect(clipFileName({ ...candidate, startMs: 3_723_000 }, 11)).toBe('clip-12-62m3s.mp4');
  });
});
