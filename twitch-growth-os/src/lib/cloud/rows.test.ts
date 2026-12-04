import { describe, expect, it } from 'vitest';
import { countRows, fromCloudRows, toCloudRows } from './rows';
import type { BacklogItem, Cta, Idea, Poll, StreamSession } from '@/types/twitch-growth';

const session: StreamSession = {
  id: 's1',
  title: 'Live build',
  theme: 'community',
  goal: 'ship the backlog',
  status: 'ended',
  startedAt: Date.parse('2026-11-20T18:00:00.000Z'),
  endedAt: Date.parse('2026-11-20T20:00:00.000Z'),
  notes: 'good chat',
  agenda: [{ id: 'a1', label: 'intro', done: true }],
  timeline: [{ id: 't1', at: Date.parse('2026-11-20T18:00:00.000Z'), kind: 'session', label: 'started' }],
};

const cta: Cta = {
  id: 'c1',
  name: 'Start creating',
  destination: 'https://pixelqrypt.com/create',
  kind: 'start-creating',
  path: '/create',
  sourceContext: 'demo',
  launches: [
    {
      id: 'l1',
      ctaId: 'c1',
      sessionId: 's1',
      at: Date.parse('2026-11-20T19:00:00.000Z'),
      sourcePrompt: 'link in chat',
      url: 'https://pixelqrypt.com/create?utm_source=twitch',
    },
  ],
};

const idea: Idea = {
  id: 'i1',
  sessionId: 's1',
  title: 'Overlay timer',
  description: 'agenda countdown',
  category: 'frontend',
  status: 'new',
  votes: 3,
  mergedInto: null,
  createdAt: Date.parse('2026-11-20T18:30:00.000Z'),
};

const poll: Poll = {
  id: 'p1',
  sessionId: null,
  question: 'next build?',
  options: [{ key: 'option-1', label: 'overlay', votes: 2 }],
  status: 'closed',
  openedAt: Date.parse('2026-11-20T18:45:00.000Z'),
  closedAt: Date.parse('2026-11-20T18:50:00.000Z'),
};

const item: BacklogItem = {
  id: 'b1',
  title: 'Overlay timer',
  description: 'agenda countdown',
  category: 'frontend',
  priority: 'high',
  status: 'doing',
  sourceIdeaId: 'i1',
  githubIssueUrl: 'https://github.com/o/r/issues/1',
  createdAt: Date.parse('2026-11-20T18:35:00.000Z'),
};

const state = { sessions: [session], ctas: [cta], ideas: [idea], polls: [poll], backlog: [item] };

describe('cloud rows', () => {
  it('round-trips the workspace through Postgres shapes', () => {
    const rows = toCloudRows(state, 'user-1');
    const back = fromCloudRows(rows);
    expect(back.sessions).toEqual([session]);
    expect(back.ctas).toEqual([cta]);
    expect(back.ideas).toEqual([idea]);
    expect(back.polls).toEqual([poll]);
    expect(back.backlog).toEqual([item]);
  });

  it('stamps every row with the signed-in owner', () => {
    const rows = toCloudRows(state, 'user-1');
    for (const table of [rows.sessions, rows.ctas, rows.ideas, rows.polls, rows.backlog]) {
      expect(table.every((row) => row.owner_id === 'user-1')).toBe(true);
    }
    expect(countRows(rows)).toBe(5);
  });

  it('keeps nulls null and never carries credentials', () => {
    const rows = toCloudRows(
      { ...state, sessions: [{ ...session, endedAt: null }] },
      'user-1',
    );
    expect(rows.sessions[0].ended_at).toBeNull();
    const json = JSON.stringify(rows);
    expect(json).not.toMatch(/accessToken|clientId|apiKey|relay-token/i);
  });

  it('survives empty and partial tables', () => {
    expect(fromCloudRows({})).toEqual({ sessions: [], ctas: [], ideas: [], polls: [], backlog: [] });
    expect(fromCloudRows({ ideas: [] }).ideas).toEqual([]);
  });
});
