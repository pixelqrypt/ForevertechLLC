import type { BacklogItem, Cta, CtaLaunch, Idea, Poll, StreamSession } from '@/types/twitch-growth';

/**
 * Row shapes for the Supabase tables in supabase/migrations/0001_tgos_cloud.sql.
 *
 * Epoch milliseconds stay milliseconds in the app and become timestamptz in
 * Postgres. Credentials are deliberately absent: Twitch and YouTube tokens stay
 * in this browser and are never part of a cloud copy.
 */

export interface SessionRow {
  owner_id: string;
  id: string;
  title: string;
  theme: string;
  goal: string;
  status: 'live' | 'ended';
  started_at: string;
  ended_at: string | null;
  notes: string;
  agenda: StreamSession['agenda'];
  timeline: StreamSession['timeline'];
}

export interface CtaRow {
  owner_id: string;
  id: string;
  name: string;
  destination: string;
  kind: Cta['kind'];
  path: string;
  source_context: string;
  launches: CtaLaunch[];
}

export interface IdeaRow {
  owner_id: string;
  id: string;
  session_id: string | null;
  title: string;
  description: string;
  category: Idea['category'];
  status: Idea['status'];
  votes: number;
  merged_into: string | null;
  created_at: string;
}

export interface PollRow {
  owner_id: string;
  id: string;
  session_id: string | null;
  question: string;
  options: Poll['options'];
  status: Poll['status'];
  opened_at: string;
  closed_at: string | null;
}

export interface BacklogRow {
  owner_id: string;
  id: string;
  title: string;
  description: string;
  category: BacklogItem['category'];
  priority: BacklogItem['priority'];
  status: BacklogItem['status'];
  source_idea_id: string | null;
  github_issue_url: string;
  created_at: string;
}

export interface CloudRows {
  sessions: SessionRow[];
  ctas: CtaRow[];
  ideas: IdeaRow[];
  polls: PollRow[];
  backlog: BacklogRow[];
}

export interface CloudState {
  sessions: StreamSession[];
  ctas: Cta[];
  ideas: Idea[];
  polls: Poll[];
  backlog: BacklogItem[];
}

export const CLOUD_TABLES = {
  sessions: { table: 'tgos_sessions', conflict: 'owner_id,id' },
  ctas: { table: 'tgos_ctas', conflict: 'owner_id,id' },
  ideas: { table: 'tgos_ideas', conflict: 'owner_id,id' },
  polls: { table: 'tgos_polls', conflict: 'owner_id,id' },
  backlog: { table: 'tgos_backlog', conflict: 'owner_id,id' },
} as const;

const toIso = (value: number | null | undefined): string | null =>
  typeof value === 'number' && Number.isFinite(value) ? new Date(value).toISOString() : null;

const fromIso = (value: string | null | undefined): number | null => {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
};

const fromIsoRequired = (value: string): number => fromIso(value) ?? 0;

export function toCloudRows(state: CloudState, ownerId: string): CloudRows {
  return {
    sessions: state.sessions.map((session) => ({
      owner_id: ownerId,
      id: session.id,
      title: session.title,
      theme: session.theme,
      goal: session.goal,
      status: session.status,
      started_at: toIso(session.startedAt) ?? new Date(0).toISOString(),
      ended_at: toIso(session.endedAt),
      notes: session.notes,
      agenda: session.agenda,
      timeline: session.timeline,
    })),
    ctas: state.ctas.map((cta) => ({
      owner_id: ownerId,
      id: cta.id,
      name: cta.name,
      destination: cta.destination,
      kind: cta.kind,
      path: cta.path,
      source_context: cta.sourceContext,
      launches: cta.launches,
    })),
    ideas: state.ideas.map((idea) => ({
      owner_id: ownerId,
      id: idea.id,
      session_id: idea.sessionId,
      title: idea.title,
      description: idea.description,
      category: idea.category,
      status: idea.status,
      votes: idea.votes,
      merged_into: idea.mergedInto,
      created_at: toIso(idea.createdAt) ?? new Date(0).toISOString(),
    })),
    polls: state.polls.map((poll) => ({
      owner_id: ownerId,
      id: poll.id,
      session_id: poll.sessionId,
      question: poll.question,
      options: poll.options,
      status: poll.status,
      opened_at: toIso(poll.openedAt) ?? new Date(0).toISOString(),
      closed_at: toIso(poll.closedAt),
    })),
    backlog: state.backlog.map((item) => ({
      owner_id: ownerId,
      id: item.id,
      title: item.title,
      description: item.description,
      category: item.category,
      priority: item.priority,
      status: item.status,
      source_idea_id: item.sourceIdeaId,
      github_issue_url: item.githubIssueUrl,
      created_at: toIso(item.createdAt) ?? new Date(0).toISOString(),
    })),
  };
}

export function fromCloudRows(rows: Partial<CloudRows>): CloudState {
  return {
    sessions: (rows.sessions ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      theme: row.theme,
      goal: row.goal,
      status: row.status,
      startedAt: fromIsoRequired(row.started_at),
      endedAt: fromIso(row.ended_at),
      notes: row.notes,
      agenda: Array.isArray(row.agenda) ? row.agenda : [],
      timeline: Array.isArray(row.timeline) ? row.timeline : [],
    })),
    ctas: (rows.ctas ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      destination: row.destination,
      kind: row.kind,
      path: row.path,
      sourceContext: row.source_context,
      launches: Array.isArray(row.launches) ? row.launches : [],
    })),
    ideas: (rows.ideas ?? []).map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      title: row.title,
      description: row.description,
      category: row.category,
      status: row.status,
      votes: row.votes,
      mergedInto: row.merged_into,
      createdAt: fromIsoRequired(row.created_at),
    })),
    polls: (rows.polls ?? []).map((row) => ({
      id: row.id,
      sessionId: row.session_id,
      question: row.question,
      options: Array.isArray(row.options) ? row.options : [],
      status: row.status,
      openedAt: fromIsoRequired(row.opened_at),
      closedAt: fromIso(row.closed_at),
    })),
    backlog: (rows.backlog ?? []).map((row) => ({
      id: row.id,
      title: row.title,
      description: row.description,
      category: row.category,
      priority: row.priority,
      status: row.status,
      sourceIdeaId: row.source_idea_id,
      githubIssueUrl: row.github_issue_url,
      createdAt: fromIsoRequired(row.created_at),
    })),
  };
}

export function countRows(rows: CloudRows): number {
  return (
    rows.sessions.length + rows.ctas.length + rows.ideas.length + rows.polls.length + rows.backlog.length
  );
}
