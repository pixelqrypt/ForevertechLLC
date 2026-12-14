import { afterEach, describe, expect, it } from 'vitest';
import type { BrainDecision } from './brain';
import {
  addToPool,
  clampThreshold,
  clearPool,
  DEFAULT_POOL_MIN,
  entryFromDecision,
  heldMessage,
  markSending,
  orderedReady,
  POOL_LIMIT,
  poolStatus,
  readPool,
  readThreshold,
  readyCount,
  releaseList,
  removeFromPool,
  unmarkSending,
  writeThreshold,
} from './pool';

function decision(overrides: Partial<BrainDecision> = {}): BrainDecision {
  return {
    verdict: 'send',
    score: 80,
    headline: 'Ready for Facebook.',
    reasons: [],
    destinations: ['facebook'],
    refused: [],
    metadata: {
      title: 'chat lost it',
      description: 'A clip.',
      tags: [],
      privacy: 'public',
      categoryId: '20',
    },
    ...overrides,
  };
}

function entry(id: string, score = 80, verdict: 'ready' | 'hold' = 'ready', addedAt = 1) {
  return entryFromDecision({
    id,
    title: `clip ${id}`,
    seconds: 20,
    kind: 'live',
    addedAt,
    decision: decision({ score, verdict: verdict === 'ready' ? 'send' : 'hold' }),
  });
}

afterEach(() => {
  clearPool();
  window.localStorage.clear();
  unmarkSending(['a', 'b', 'c']);
});

describe('readiness', () => {
  it('counts a clip as ready only when the check sends it and the score is 60 or more', () => {
    expect(entry('a', 60).verdict).toBe('ready');
    expect(entry('b', 59).verdict).toBe('hold');
    expect(entry('c', 100, 'hold').verdict).toBe('hold');
  });

  it('keeps the title the check would post, not the raw one', () => {
    const row = entryFromDecision({
      id: 'a',
      title: '',
      seconds: 20,
      kind: 'job',
      decision: decision({ metadata: { ...decision().metadata, title: 'Tidied title' } }),
    });
    expect(row.title).toBe('Tidied title');
  });
});

describe('the pool list', () => {
  it('adds a clip and reads it back', () => {
    addToPool(entry('a'));
    expect(readPool()).toHaveLength(1);
    expect(readyCount()).toBe(1);
  });

  it('updates the row for a clip that is already there', () => {
    addToPool(entry('a', 80));
    addToPool(entry('a', 40, 'hold'));
    const rows = readPool();
    expect(rows).toHaveLength(1);
    expect(rows[0].score).toBe(40);
    expect(readyCount()).toBe(0);
  });

  it('keeps at most the newest 40 clips', () => {
    for (let index = 0; index < POOL_LIMIT + 5; index += 1) {
      addToPool(entry(`clip-${index}`, 80, 'ready', index + 1));
    }
    expect(readPool()).toHaveLength(POOL_LIMIT);
    expect(readPool()[0].id).toBe(`clip-${POOL_LIMIT + 4}`);
  });

  it('removes and clears', () => {
    addToPool(entry('a'));
    addToPool(entry('b'));
    removeFromPool('a');
    expect(readPool().map((row) => row.id)).toEqual(['b']);
    clearPool();
    expect(readPool()).toEqual([]);
  });

  it('ignores junk in storage', () => {
    window.localStorage.setItem('tgos.publish.pool.v1', 'not json');
    expect(readPool()).toEqual([]);
    window.localStorage.setItem('tgos.publish.pool.v1', JSON.stringify([{ id: '' }]));
    expect(readPool()).toEqual([]);
  });
});

describe('the threshold', () => {
  it('starts at 24 and stays between 2 and 24', () => {
    expect(readThreshold()).toBe(DEFAULT_POOL_MIN);
    expect(writeThreshold(1)).toBe(2);
    expect(writeThreshold(30)).toBe(24);
    expect(writeThreshold(4)).toBe(4);
    expect(readThreshold()).toBe(4);
    expect(clampThreshold(Number.NaN)).toBe(DEFAULT_POOL_MIN);
  });

  it('is not enough until the ready count reaches it', () => {
    writeThreshold(3);
    addToPool(entry('a'));
    addToPool(entry('b'));
    expect(poolStatus().enough).toBe(false);
    addToPool(entry('c'));
    expect(poolStatus().enough).toBe(true);
    expect(poolStatus().held).toBe(0);
  });
});

describe('release order', () => {
  it('sends the best score first, then the older clip', () => {
    addToPool(entry('a', 70, 'ready', 10));
    addToPool(entry('b', 95, 'ready', 20));
    addToPool(entry('c', 70, 'ready', 5));
    addToPool(entry('held', 20, 'hold', 1));
    expect(orderedReady().map((row) => row.id)).toEqual(['b', 'c', 'a']);
  });

  it('takes no more than the day has room for', () => {
    addToPool(entry('a', 70, 'ready', 10));
    addToPool(entry('b', 95, 'ready', 20));
    expect(releaseList(1).map((row) => row.id)).toEqual(['b']);
    expect(releaseList(0)).toEqual([]);
  });

  it('skips a clip that is sending right now', () => {
    addToPool(entry('a', 90, 'ready', 10));
    addToPool(entry('b', 80, 'ready', 20));
    markSending(['a']);
    expect(releaseList(2).map((row) => row.id)).toEqual(['b']);
    unmarkSending(['a']);
    expect(releaseList(2).map((row) => row.id)).toEqual(['a', 'b']);
  });
});

describe('the held sentence', () => {
  it('says how many clips are ready and what it waits for', () => {
    writeThreshold(3);
    addToPool(entry('a'));
    expect(heldMessage(poolStatus())).toBe(
      'Held in the pool: 1 of 3 ready clips. Nothing posts until 3 are ready.',
    );
  });
});
