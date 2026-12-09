import { describe, expect, it } from 'vitest';
import { isShouty, postIssues, tidyMetadata } from './check';
import type { ClipMetadata } from './types';

function clip(over: Partial<ClipMetadata> = {}): ClipMetadata {
  return {
    title: 'chat lost it',
    description: 'Clip from my stream at 0:42. Cut, reframed and captioned in the browser.',
    tags: ['shorts', 'clips'],
    privacy: 'public',
    categoryId: '20',
    ...over,
  };
}

describe('isShouty', () => {
  it('flags a mostly capital title', () => {
    expect(isShouty('CHAT LOST IT')).toBe(true);
  });

  it('leaves a normal title alone', () => {
    expect(isShouty('chat lost it')).toBe(false);
  });

  it('ignores short titles', () => {
    expect(isShouty('GG')).toBe(false);
  });
});

describe('postIssues', () => {
  it('passes the text the app builds', () => {
    expect(postIssues(clip())).toEqual([]);
  });

  it('flags a shouted title with the fix', () => {
    const issues = postIssues(clip({ title: 'CHAT LOST IT' }));
    expect(issues).toHaveLength(1);
    expect(issues[0].field).toBe('title');
    expect(issues[0].hint).toContain('normal case');
  });

  it('flags bait words', () => {
    const issues = postIssues(
      clip({ description: 'Free vbucks giveaway in this clip, join now and win.' }),
    );
    expect(issues.map((issue) => issue.message)).toEqual([
      expect.stringContaining('free vbucks'),
      expect.stringContaining('giveaway'),
    ]);
  });

  it('flags a link', () => {
    const issues = postIssues(clip({ description: `${clip().description} https://example.com` }));
    expect(issues.some((issue) => issue.message.includes('link'))).toBe(true);
  });

  it('flags a pile of hashtags', () => {
    const issues = postIssues(clip({ description: 'Clip from my stream. #a #b #c #d' }));
    expect(issues.some((issue) => issue.message.includes('hashtags'))).toBe(true);
  });
});

describe('tidyMetadata', () => {
  it('turns a shouted title into a normal line', () => {
    expect(tidyMetadata(clip({ title: 'CHAT LOST IT' })).title).toBe('Chat lost it');
  });

  it('keeps three hashtags and drops the rest', () => {
    const result = tidyMetadata(clip({ description: 'Clip from my stream. #a #b #c #d #e' }));
    expect(result.description).toBe('Clip from my stream. #a #b #c');
  });

  it('drops bait tags, the hash sign and repeats', () => {
    const result = tidyMetadata(clip({ tags: ['#Shorts', 'shorts', 'free vbucks', 'clips'] }));
    expect(result.tags).toEqual(['shorts', 'clips']);
  });

  it('gives an empty title a name', () => {
    expect(tidyMetadata(clip({ title: '   ' })).title).toBe('Untitled clip');
  });

  it('leaves the words of the text alone', () => {
    const text = 'Clip from my stream. This is my voice and my gameplay.';
    expect(tidyMetadata(clip({ description: text })).description).toBe(text);
  });
});
