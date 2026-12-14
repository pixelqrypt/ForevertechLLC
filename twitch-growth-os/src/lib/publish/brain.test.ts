import { describe, expect, it } from 'vitest';
import {
  decide,
  HISTORY_KEY,
  limitFor,
  readHistory,
  recordPost,
  refusalFor,
  repeatOf,
  type ClipFacts,
  type RecentPost,
} from './brain';
import type { ClipMetadata } from './types';

function memoryStore(seed: Record<string, string> = {}) {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    dump: () => Object.fromEntries(map),
  };
}

function text(over: Partial<ClipMetadata> = {}): ClipMetadata {
  return {
    title: 'chat lost it',
    description: 'Clip from my stream at 0:42. Cut, reframed and captioned in the browser.',
    tags: ['shorts', 'clips'],
    privacy: 'public',
    categoryId: '20',
    ...over,
  };
}

function facts(over: Partial<ClipFacts> = {}): ClipFacts {
  return { seconds: 30, width: 1080, height: 1920, bytes: 8 * 1024 * 1024, metadata: text(), ...over };
}

describe('platform limits', () => {
  it('knows the Shorts ceiling', () => {
    expect(limitFor('youtube')?.maxSeconds).toBe(180);
  });

  it('refuses a clip over the Shorts ceiling and names the number', () => {
    const message = refusalFor(limitFor('youtube')!, facts({ seconds: 240 }));
    expect(message).toContain('4 minutes');
    expect(message).toContain('3 minutes at most');
  });

  it('refuses a wide clip for a destination that fills the phone', () => {
    const message = refusalFor(limitFor('youtube')!, facts({ width: 1920, height: 1080 }));
    expect(message).toContain('wide');
  });

  it('refuses a clip below the minimum length', () => {
    expect(refusalFor(limitFor('instagram')!, facts({ seconds: 2 }))).toContain('at least 3 seconds');
  });

  it('lets a normal vertical clip through everywhere', () => {
    for (const id of ['youtube', 'instagram', 'facebook'] as const) {
      expect(refusalFor(limitFor(id)!, facts())).toBeNull();
    }
  });

  it('has no limit entry for a custom endpoint', () => {
    expect(limitFor('custom')).toBeNull();
  });
});

describe('decide', () => {
  it('sends a good vertical clip to every chosen destination', () => {
    const decision = decide(facts(), { platforms: ['youtube', 'instagram', 'facebook'] });
    expect(decision.verdict).toBe('send');
    expect(decision.destinations).toEqual(['youtube', 'instagram', 'facebook']);
    expect(decision.refused).toEqual([]);
    expect(decision.score).toBe(100);
  });

  it('drops the destinations that cannot take a long clip', () => {
    const decision = decide(facts({ seconds: 240 }), {
      platforms: ['youtube', 'instagram', 'facebook'],
    });
    expect(decision.verdict).toBe('send');
    expect(decision.destinations).toEqual(['facebook']);
    expect(decision.refused.map((row) => row.platform)).toEqual(['youtube', 'instagram']);
  });

  it('keeps a 60 second clip inside every limit', () => {
    const decision = decide(facts({ seconds: 60 }), {
      platforms: ['youtube', 'instagram', 'facebook'],
    });
    expect(decision.destinations).toEqual(['youtube', 'instagram', 'facebook']);
  });

  it('refuses a clip longer than a minute for Instagram, with its number', () => {
    const message = refusalFor(limitFor('instagram')!, facts({ seconds: 90 })) ?? '';
    expect(message).toContain('1 minute');
    expect(message).toContain('at most');
  });

  it('drops a wide clip from Shorts and Reels but keeps Facebook', () => {
    const decision = decide(facts({ width: 1920, height: 1080 }), {
      platforms: ['youtube', 'instagram', 'facebook'],
    });
    expect(decision.destinations).toEqual(['facebook']);
  });

  it('holds a clip when no destination can take it', () => {
    const decision = decide(facts({ seconds: 2 }), { platforms: ['instagram', 'facebook'] });
    expect(decision.verdict).toBe('hold');
    expect(decision.destinations).toEqual([]);
    expect(decision.headline).toContain('Held');
  });

  it('holds a one second clip whole, instead of posting it to YouTube alone', () => {
    const decision = decide(facts({ seconds: 1 }), {
      platforms: ['youtube', 'instagram', 'facebook'],
    });
    expect(decision.verdict).toBe('hold');
    expect(decision.destinations).toEqual([]);
    expect(decision.refused.map((row) => row.platform)).toEqual(['youtube', 'instagram', 'facebook']);
    expect(decision.reasons.join(' ')).toContain('This clip is 1 second.');
    expect(decision.reasons.join(' ')).toContain('at least 3 seconds');
  });

  it('holds a clip with no title', () => {
    const decision = decide(facts({ metadata: text({ title: '   ' }) }), { platforms: ['youtube'] });
    expect(decision.verdict).toBe('hold');
    expect(decision.headline).toContain('title');
  });

  it('reports a repeated title and takes score off', () => {
    const now = 1_700_000_000_000;
    const decision = decide(facts(), {
      platforms: ['youtube'],
      now,
      recent: [{ title: 'Chat lost it', at: now - 60 * 60 * 1000 }],
    });
    expect(decision.reasons.some((line) => line.includes('You posted a clip titled'))).toBe(true);
    expect(decision.score).toBe(80);
  });

  it('reports the same file posted twice', () => {
    const now = 1_700_000_000_000;
    const decision = decide(facts({ metadata: text({ title: 'a new title' }) }), {
      platforms: ['youtube'],
      now,
      recent: [{ title: 'something else', bytes: 8 * 1024 * 1024, at: now - 5 * 60 * 1000 }],
    });
    expect(decision.reasons.some((line) => line.includes('same file'))).toBe(true);
    expect(decision.score).toBe(80);
  });

  it('tidies the text it returns', () => {
    const decision = decide(facts({ metadata: text({ title: 'CHAT LOST IT' }) }), {
      platforms: ['youtube'],
    });
    expect(decision.metadata.title).toBe('Chat lost it');
  });
});

describe('post history', () => {
  it('records and reads back a post', () => {
    const store = memoryStore();
    const now = 1_700_000_000_000;
    recordPost({ title: 'chat lost it', bytes: 12, at: now }, store);
    expect(readHistory(store, now)).toEqual([{ title: 'chat lost it', bytes: 12, at: now }]);
    expect(store.dump()[HISTORY_KEY]).toContain('chat lost it');
  });

  it('drops a post older than two weeks', () => {
    const store = memoryStore();
    const now = 1_700_000_000_000;
    const old = now - 20 * 24 * 60 * 60 * 1000;
    store.setItem(HISTORY_KEY, JSON.stringify([{ title: 'old', at: old }]));
    expect(readHistory(store, now)).toEqual([]);
  });

  it('ignores a broken record', () => {
    const store = memoryStore({ [HISTORY_KEY]: '{not json' });
    expect(readHistory(store, Date.now())).toEqual([]);
  });
});

describe('repeatOf', () => {
  const now = 1_700_000_000_000;
  const recent: RecentPost[] = [{ title: 'Chat   Lost IT', at: now - 3600_000 }];

  it('matches a title with different spacing and case', () => {
    expect(repeatOf(text({ title: 'chat lost it' }), 9, recent, now)).not.toBeNull();
  });

  it('matches the same file size', () => {
    expect(repeatOf(text({ title: 'other' }), 9, [{ title: 'x', bytes: 9, at: now - 1000 }], now)).not.toBeNull();
  });

  it('ignores a post older than a week', () => {
    expect(repeatOf(text({ title: 'chat lost it' }), 9, recent, now + 8 * 24 * 3600_000)).toBeNull();
  });
});
