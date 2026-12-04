import { useCallback, useMemo } from 'react';
import { uid, useLocalStorage } from '@/lib/storage';
import type {
  BacklogItem,
  Cta,
  CtaLaunch,
  GrowthState,
  Idea,
  Poll,
  StreamSession,
  TimelineKind,
  TwitchCredentials,
} from '@/types/twitch-growth';
import { AGENDA_TEMPLATE, CTA_LIBRARY } from './defaults';
import { buildTrackedUrl } from './funnel';

export const GROWTH_KEYS = {
  sessions: 'tgos.sessions.v1',
  activeSession: 'tgos.active-session.v1',
  ctas: 'tgos.ctas.v1',
  ideas: 'tgos.ideas.v1',
  polls: 'tgos.polls.v1',
  backlog: 'tgos.backlog.v1',
  credentials: 'tgos.twitch.v1',
  preferences: 'tgos.preferences.v1',
} as const;

const SEEDED_CTAS: Cta[] = CTA_LIBRARY.map((template) => ({
  id: `cta-${template.kind}`,
  name: template.name,
  destination: `https://pixelqrypt.com${template.path}`,
  kind: template.kind,
  path: template.path,
  sourceContext: template.sourceContext,
  launches: [],
}));

export interface NewSessionInput {
  title: string;
  theme: string;
  goal: string;
}

/**
 * Everything the workspace stores lives in localStorage.
 *
 * Actions are plain functions over the setters, so a component never has to know
 * about storage keys. The shape matches the design doc's data model even though
 * persistence is local: swapping `useLocalStorage` for a Supabase-backed hook is
 * the whole migration.
 */
export type GrowthStore = ReturnType<typeof useGrowthState>;

export function useGrowthState(): GrowthState & {
  savedSessions: StreamSession[];
  activeSession: StreamSession | null;
  startSession: (input: NewSessionInput) => string;
  endSession: () => void;
  setActiveSession: (id: string | null) => void;
  updateSession: (id: string, patch: Partial<StreamSession>) => void;
  setNotes: (notes: string) => void;
  toggleAgenda: (itemId: string) => void;
  addAgendaItem: (label: string) => void;
  logEvent: (kind: TimelineKind, label: string, detail?: string) => void;
  addCta: (input: Omit<Cta, 'id' | 'launches'>) => void;
  updateCta: (id: string, patch: Partial<Cta>) => void;
  launchCta: (ctaId: string, sourcePrompt: string) => string | null;
  addIdea: (idea: Omit<Idea, 'id' | 'createdAt' | 'status' | 'votes' | 'mergedInto'>) => void;
  voteIdea: (id: string, delta: number) => void;
  setIdeaStatus: (id: string, status: Idea['status']) => void;
  mergeIdeas: (sourceId: string, targetId: string) => void;
  promoteIdea: (id: string) => string | null;
  createPoll: (question: string, options: string[]) => string | null;
  castVote: (pollId: string, optionKey: string) => void;
  closePoll: (pollId: string) => void;
  addBacklogItem: (input: Omit<BacklogItem, 'id' | 'createdAt'>) => void;
  updateBacklogItem: (id: string, patch: Partial<BacklogItem>) => void;
  credentials: TwitchCredentials | null;
  saveCredentials: (credentials: TwitchCredentials | null) => void;
} {
  const [savedSessions, setSessions] = useLocalStorage<StreamSession[]>(GROWTH_KEYS.sessions, []);
  const [activeSessionId, setActiveSessionId] = useLocalStorage<string | null>(
    GROWTH_KEYS.activeSession,
    null,
  );
  const [ctas, setCtas] = useLocalStorage<Cta[]>(GROWTH_KEYS.ctas, SEEDED_CTAS);
  const [ideas, setIdeas] = useLocalStorage<Idea[]>(GROWTH_KEYS.ideas, []);
  const [polls, setPolls] = useLocalStorage<Poll[]>(GROWTH_KEYS.polls, []);
  const [backlog, setBacklog] = useLocalStorage<BacklogItem[]>(GROWTH_KEYS.backlog, []);
  const [credentials, setCredentials] = useLocalStorage<TwitchCredentials | null>(
    GROWTH_KEYS.credentials,
    null,
  );

  const activeSession = useMemo(
    () => savedSessions.find((session) => session.id === activeSessionId) ?? null,
    [savedSessions, activeSessionId],
  );

  const startSession = useCallback(
    (input: NewSessionInput) => {
      const id = uid();
      const startedAt = Date.now();
      const session: StreamSession = {
        id,
        title: input.title.trim() || 'Untitled stream',
        theme: input.theme,
        goal: input.goal.trim(),
        status: 'live',
        startedAt,
        endedAt: null,
        notes: '',
        agenda: AGENDA_TEMPLATE.map((label) => ({ id: uid(), label, done: false })),
        timeline: [
          {
            id: uid(),
            at: startedAt,
            kind: 'session',
            label: `Session started — ${input.theme}`,
            detail: input.goal.trim() || undefined,
          },
        ],
      };
      setSessions((previous) => [session, ...previous]);
      setActiveSessionId(id);
      return id;
    },
    [setSessions, setActiveSessionId],
  );

  const endSession = useCallback(() => {
    if (!activeSessionId) return;
    const endedAt = Date.now();
    setSessions((previous) =>
      previous.map((session) =>
        session.id === activeSessionId
          ? {
              ...session,
              status: 'ended',
              endedAt,
              timeline: [
                ...session.timeline,
                { id: uid(), at: endedAt, kind: 'session', label: 'Session ended' },
              ],
            }
          : session,
      ),
    );
  }, [activeSessionId, setSessions]);

  const setActiveSession = useCallback(
    (id: string | null) => setActiveSessionId(id),
    [setActiveSessionId],
  );

  const updateSession = useCallback(
    (id: string, patch: Partial<StreamSession>) => {
      setSessions((previous) =>
        previous.map((session) => (session.id === id ? { ...session, ...patch } : session)),
      );
    },
    [setSessions],
  );

  const setNotes = useCallback(
    (notes: string) => {
      if (!activeSessionId) return;
      updateSession(activeSessionId, { notes });
    },
    [activeSessionId, updateSession],
  );

  const toggleAgenda = useCallback(
    (itemId: string) => {
      if (!activeSessionId) return;
      setSessions((previous) =>
        previous.map((session) =>
          session.id === activeSessionId
            ? {
                ...session,
                agenda: session.agenda.map((item) =>
                  item.id === itemId ? { ...item, done: !item.done } : item,
                ),
              }
            : session,
        ),
      );
    },
    [activeSessionId, setSessions],
  );

  const addAgendaItem = useCallback(
    (label: string) => {
      const clean = label.trim();
      if (!clean || !activeSessionId) return;
      setSessions((previous) =>
        previous.map((session) =>
          session.id === activeSessionId
            ? { ...session, agenda: [...session.agenda, { id: uid(), label: clean, done: false }] }
            : session,
        ),
      );
    },
    [activeSessionId, setSessions],
  );

  const logEvent = useCallback(
    (kind: TimelineKind, label: string, detail?: string) => {
      if (!activeSessionId) return;
      setSessions((previous) =>
        previous.map((session) =>
          session.id === activeSessionId
            ? {
                ...session,
                timeline: [
                  ...session.timeline,
                  { id: uid(), at: Date.now(), kind, label, detail },
                ],
              }
            : session,
        ),
      );
    },
    [activeSessionId, setSessions],
  );

  const addCta = useCallback(
    (input: Omit<Cta, 'id' | 'launches'>) => {
      setCtas((previous) => [...previous, { ...input, id: uid(), launches: [] }]);
    },
    [setCtas],
  );

  const updateCta = useCallback(
    (id: string, patch: Partial<Cta>) => {
      setCtas((previous) => previous.map((cta) => (cta.id === id ? { ...cta, ...patch } : cta)));
    },
    [setCtas],
  );

  const launchCta = useCallback(
    (ctaId: string, sourcePrompt: string) => {
      const cta = ctas.find((item) => item.id === ctaId);
      if (!cta) return null;

      const url = buildTrackedUrl(cta, {
        sessionId: activeSessionId,
        prompt: sourcePrompt,
        channel: credentials?.login,
      });
      const launch: CtaLaunch = {
        id: uid(),
        ctaId,
        sessionId: activeSessionId,
        at: Date.now(),
        sourcePrompt,
        url,
      };

      setCtas((previous) =>
        previous.map((item) =>
          item.id === ctaId ? { ...item, launches: [launch, ...item.launches] } : item,
        ),
      );
      logEvent('cta', `CTA launched — ${cta.name}`, sourcePrompt || undefined);
      return url;
    },
    [activeSessionId, credentials?.login, ctas, logEvent, setCtas],
  );

  const addIdea = useCallback(
    (input: Omit<Idea, 'id' | 'createdAt' | 'status' | 'votes' | 'mergedInto'>) => {
      const idea: Idea = {
        ...input,
        id: uid(),
        createdAt: Date.now(),
        status: 'new',
        votes: 0,
        mergedInto: null,
      };
      setIdeas((previous) => [idea, ...previous]);
      logEvent('idea', `Idea captured — ${idea.title}`);
    },
    [logEvent, setIdeas],
  );

  const voteIdea = useCallback(
    (id: string, delta: number) => {
      setIdeas((previous) =>
        previous.map((idea) =>
          idea.id === id ? { ...idea, votes: Math.max(0, idea.votes + delta) } : idea,
        ),
      );
    },
    [setIdeas],
  );

  const setIdeaStatus = useCallback(
    (id: string, status: Idea['status']) => {
      setIdeas((previous) =>
        previous.map((idea) => (idea.id === id ? { ...idea, status } : idea)),
      );
    },
    [setIdeas],
  );

  const mergeIdeas = useCallback(
    (sourceId: string, targetId: string) => {
      if (sourceId === targetId) return;
      setIdeas((previous) => {
        const source = previous.find((idea) => idea.id === sourceId);
        if (!source) return previous;
        return previous.map((idea) => {
          if (idea.id === sourceId) {
            return { ...idea, status: 'grouped' as const, mergedInto: targetId };
          }
          if (idea.id === targetId) {
            return { ...idea, votes: idea.votes + source.votes };
          }
          return idea;
        });
      });
    },
    [setIdeas],
  );

  const promoteIdea = useCallback(
    (id: string) => {
      const idea = ideas.find((item) => item.id === id);
      if (!idea) return null;

      const item: BacklogItem = {
        id: uid(),
        title: idea.title,
        description: idea.description,
        category: idea.category,
        priority: idea.votes >= 5 ? 'high' : idea.votes >= 2 ? 'medium' : 'low',
        status: 'todo',
        sourceIdeaId: idea.id,
        githubIssueUrl: '',
        createdAt: Date.now(),
      };
      setBacklog((previous) => [item, ...previous]);
      setIdeas((previous) =>
        previous.map((entry) => (entry.id === id ? { ...entry, status: 'promoted' } : entry)),
      );
      logEvent('idea', `Promoted to backlog — ${idea.title}`, `${idea.votes} votes`);
      return item.id;
    },
    [ideas, logEvent, setBacklog, setIdeas],
  );

  const createPoll = useCallback(
    (question: string, options: string[]) => {
      const cleaned = options.map((option) => option.trim()).filter(Boolean);
      if (!question.trim() || cleaned.length < 2) return null;

      const poll: Poll = {
        id: uid(),
        sessionId: activeSessionId,
        question: question.trim(),
        options: cleaned.map((label, index) => ({ key: `option-${index + 1}`, label, votes: 0 })),
        status: 'open',
        openedAt: Date.now(),
        closedAt: null,
      };
      setPolls((previous) => [poll, ...previous]);
      logEvent('poll', `Poll opened — ${poll.question}`);
      return poll.id;
    },
    [activeSessionId, logEvent, setPolls],
  );

  const castVote = useCallback(
    (pollId: string, optionKey: string) => {
      setPolls((previous) =>
        previous.map((poll) =>
          poll.id === pollId && poll.status === 'open'
            ? {
                ...poll,
                options: poll.options.map((option) =>
                  option.key === optionKey ? { ...option, votes: option.votes + 1 } : option,
                ),
              }
            : poll,
        ),
      );
    },
    [setPolls],
  );

  const closePoll = useCallback(
    (pollId: string) => {
      setPolls((previous) =>
        previous.map((poll) =>
          poll.id === pollId ? { ...poll, status: 'closed', closedAt: Date.now() } : poll,
        ),
      );
    },
    [setPolls],
  );

  const addBacklogItem = useCallback(
    (input: Omit<BacklogItem, 'id' | 'createdAt'>) => {
      setBacklog((previous) => [{ ...input, id: uid(), createdAt: Date.now() }, ...previous]);
    },
    [setBacklog],
  );

  const updateBacklogItem = useCallback(
    (id: string, patch: Partial<BacklogItem>) => {
      setBacklog((previous) =>
        previous.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    },
    [setBacklog],
  );

  const saveCredentials = useCallback(
    (next: TwitchCredentials | null) => setCredentials(next),
    [setCredentials],
  );

  return {
    sessions: savedSessions,
    savedSessions,
    activeSessionId,
    activeSession,
    ctas,
    ideas,
    polls,
    backlog,
    credentials,
    startSession,
    endSession,
    setActiveSession,
    updateSession,
    setNotes,
    toggleAgenda,
    addAgendaItem,
    logEvent,
    addCta,
    updateCta,
    launchCta,
    addIdea,
    voteIdea,
    setIdeaStatus,
    mergeIdeas,
    promoteIdea,
    createPoll,
    castVote,
    closePoll,
    addBacklogItem,
    updateBacklogItem,
    saveCredentials,
  };
}
