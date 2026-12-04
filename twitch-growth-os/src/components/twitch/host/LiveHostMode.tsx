import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardCopy,
  Clock,
  ExternalLink,
  Lightbulb,
  Play,
  Plus,
  Radio,
  Square,
  Target,
  Trash2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EmptyState } from '@/components/ui/empty-state';
import { PROMPT_BANK, STREAM_THEMES } from '@/lib/growth/defaults';
import type { GrowthStore } from '@/lib/growth/state';
import { formatOffset } from '@/lib/signals/analyze';
import { toast } from 'sonner';
import { Panel, RealityNote, SectionHeading } from '../shared/shared';

interface LiveHostModeProps {
  growth: GrowthStore;
  onNavigate: (tab: string) => void;
}

function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

export function LiveHostMode({ growth, onNavigate }: LiveHostModeProps) {
  const session = growth.activeSession;
  const [title, setTitle] = useState('');
  const [theme, setTheme] = useState(STREAM_THEMES[0]);
  const [goal, setGoal] = useState('');
  const [prompt, setPrompt] = useState('');
  const [lastLaunch, setLastLaunch] = useState<{ name: string; url: string } | null>(null);
  const [agendaDraft, setAgendaDraft] = useState('');
  const now = useNow(session?.status === 'live');

  const stats = useMemo(() => {
    if (!session) return { prompts: 0, ctas: 0, ideas: 0, polls: 0 };
    return {
      prompts: session.timeline.filter((event) => event.kind === 'prompt').length,
      ctas: session.timeline.filter((event) => event.kind === 'cta').length,
      ideas: growth.ideas.filter((idea) => idea.sessionId === session.id).length,
      polls: growth.polls.filter((poll) => poll.sessionId === session.id).length,
    };
  }, [growth.ideas, growth.polls, session]);

  const elapsed = session ? (session.endedAt ?? now) - session.startedAt : 0;
  const totalLaunches = growth.ctas.reduce((total, cta) => total + cta.launches.length, 0);

  function handleStart() {
    const id = growth.startSession({ title, theme, goal });
    if (id) {
      setTitle('');
      setGoal('');
      toast.success('Session started — the timeline is recording.');
    }
  }

  function handleLaunch(ctaId: string, name: string) {
    const url = growth.launchCta(ctaId, prompt);
    if (!url) {
      toast.error('That CTA no longer exists.');
      return;
    }
    setLastLaunch({ name, url });
    toast.success(`${name} launch recorded.`);
  }

  function handleUsePrompt(text: string) {
    setPrompt(text);
    growth.logEvent('prompt', 'Prompt used', text);
    toast.success('Prompt set — it will be attached to the next CTA launch.');
  }

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.error('Clipboard is blocked in this browser.');
    }
  }

  if (!session) {
    const reconnectable = growth.sessions.filter((entry) => entry.status === 'ended').slice(0, 4);
    return (
      <div className="space-y-6">
        <SectionHeading
          title="Live host mode"
          description="Plan the stream, keep the agenda in front of you, and launch CTAs without leaving the control surface."
        />
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Start a session</CardTitle>
              <CardDescription>
                A session stores your goal, agenda and every prompt, CTA and idea from tonight.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="session-title">Tonight’s title</Label>
                  <Input
                    id="session-title"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="Shipping the gallery with chat"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="session-theme">Theme</Label>
                  <Select value={theme} onValueChange={setTheme}>
                    <SelectTrigger id="session-theme">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {STREAM_THEMES.map((option) => (
                        <SelectItem key={option} value={option}>
                          {option}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="session-goal">One goal for the session</Label>
                <Input
                  id="session-goal"
                  value={goal}
                  onChange={(event) => setGoal(event.target.value)}
                  placeholder="Finish the creator flow and get one idea from chat into the backlog"
                />
              </div>
              <Button onClick={handleStart} disabled={!title.trim()}>
                <Play className="h-4 w-4" />
                Start session
              </Button>
              <RealityNote>
                Sessions, agendas and notes are stored in this browser. Nothing is sent anywhere until you connect
                Twitch.
              </RealityNote>
            </CardContent>
          </Card>

          <Panel title="Previous sessions" description="Pick one back up without losing its timeline.">
            {reconnectable.length === 0 ? (
              <EmptyState
                title="No sessions yet"
                description="Start one and it will appear here with its agenda and notes."
              />
            ) : (
              <ul className="space-y-2">
                {reconnectable.map((entry) => (
                  <li key={entry.id} className="rounded-md border p-2">
                    <p className="text-sm font-medium">{entry.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(entry.startedAt).toLocaleDateString()} · {entry.timeline.length} events
                    </p>
                    <div className="mt-2 flex gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => growth.setActiveSession(entry.id)}>
                        Open
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          growth.updateSession(entry.id, { status: 'live', endedAt: null });
                          growth.setActiveSession(entry.id);
                          toast.success('Session resumed.');
                        }}
                      >
                        Resume
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    );
  }

  const agendaDone = session.agenda.filter((item) => item.done).length;

  return (
    <div className="space-y-6">
      <SectionHeading
        title={session.title}
        description={`${session.theme}${session.goal ? ` · ${session.goal}` : ''}`}
        actions={
          <>
            <Badge variant={session.status === 'live' ? 'default' : 'outline'} className="gap-1.5">
              <Radio className="h-3 w-3" />
              {session.status === 'live' ? 'Live' : 'Ended'}
            </Badge>
            <Badge variant="outline" className="gap-1.5 tabular-nums">
              <Clock className="h-3 w-3" />
              {formatOffset(elapsed)}
            </Badge>
            {session.status === 'live' ? (
              <Button variant="destructive" size="sm" onClick={growth.endSession}>
                <Square className="h-4 w-4" />
                End session
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  growth.updateSession(session.id, { status: 'live', endedAt: null });
                  growth.logEvent('session', 'Session resumed');
                }}
              >
                <Play className="h-4 w-4" />
                Resume
              </Button>
            )}
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="order-2 space-y-4 lg:order-1 lg:col-span-2">
          <Panel
            title="Run of show"
            description={`${agendaDone}/${session.agenda.length} agenda items done`}
            actions={
              <Button size="sm" variant="ghost" onClick={() => onNavigate('community')}>
                <Lightbulb className="h-4 w-4" />
                Build room
              </Button>
            }
          >
            <ul className="space-y-1.5">
              {session.agenda.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => growth.toggleAgenda(item.id)}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-muted"
                  >
                    <CheckCircle2
                      className={`h-4 w-4 shrink-0 ${item.done ? 'text-emerald-600' : 'text-muted-foreground/40'}`}
                    />
                    <span className={item.done ? 'text-muted-foreground line-through' : ''}>{item.label}</span>
                  </button>
                </li>
              ))}
            </ul>
            <form
              className="mt-3 flex gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                growth.addAgendaItem(agendaDraft);
                setAgendaDraft('');
              }}
            >
              <Input
                value={agendaDraft}
                onChange={(event) => setAgendaDraft(event.target.value)}
                placeholder="Add a segment…"
                className="h-9"
              />
              <Button type="submit" size="sm" variant="outline" disabled={!agendaDraft.trim()}>
                <Plus className="h-4 w-4" />
                Add
              </Button>
            </form>
          </Panel>

          <Panel
            title="Prompt deck"
            description="Pick the next thing to say. Using a prompt attaches it to the CTA launches that follow."
          >
            <div className="grid gap-2 sm:grid-cols-2">
              {PROMPT_BANK.map((entry) => (
                <div key={entry.id} className="flex flex-col justify-between rounded-md border p-2.5">
                  <p className="text-sm">{entry.text}</p>
                  <div className="mt-2 flex items-center gap-1.5">
                    <Badge variant="outline" className="text-[10px] uppercase">
                      {entry.kind}
                    </Badge>
                    <Button size="sm" variant="ghost" className="ml-auto h-7 px-2" onClick={() => handleUsePrompt(entry.text)}>
                      Use
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7"
                      onClick={() => copy(entry.text, 'Prompt')}
                      aria-label="Copy prompt"
                    >
                      <ClipboardCopy className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </Panel>

          <Panel title="Session timeline" description="Everything you triggered tonight, newest first.">
            {session.timeline.length === 0 ? (
              <EmptyState title="Nothing logged yet" description="Prompts, CTAs, polls and ideas land here." />
            ) : (
              <ol className="space-y-2">
                {[...session.timeline].reverse().slice(0, 40).map((event) => (
                  <li key={event.id} className="flex gap-3 rounded-md border px-3 py-2">
                    <span className="w-12 shrink-0 text-xs tabular-nums text-muted-foreground">
                      {formatOffset(event.at - session.startedAt)}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-medium">{event.label}</p>
                      {event.detail ? (
                        <p className="truncate text-xs text-muted-foreground">{event.detail}</p>
                      ) : null}
                    </div>
                    <Badge variant="outline" className="ml-auto h-fit text-[10px] uppercase">
                      {event.kind}
                    </Badge>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>

        <div className="order-1 space-y-4 lg:order-2">
          <Card className="border-primary/30">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Target className="h-4 w-4" />
                CTA quick launch
              </CardTitle>
              <CardDescription>One tap to surface a tracked link. Nothing is posted automatically.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="cta-context" className="text-xs">
                  What just happened?
                </Label>
                <Input
                  id="cta-context"
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  placeholder="Optional: the prompt or moment this follows"
                  className="h-9"
                />
              </div>
              <div className="grid gap-2">
                {growth.ctas.map((cta) => (
                  <Button
                    key={cta.id}
                    className="h-12 justify-start"
                    variant="outline"
                    onClick={() => handleLaunch(cta.id, cta.name)}
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span className="flex-1 text-left">{cta.name}</span>
                    <span className="text-xs text-muted-foreground">{cta.launches.length}</span>
                  </Button>
                ))}
              </div>

              {lastLaunch ? (
                <div className="space-y-1 rounded-md border bg-muted/40 p-2">
                  <p className="text-xs font-medium">Last launch · {lastLaunch.name}</p>
                  <p className="break-all text-[11px] text-muted-foreground">{lastLaunch.url}</p>
                  <div className="flex gap-1.5 pt-1">
                    <Button size="sm" variant="outline" onClick={() => copy(lastLaunch.url, 'Tracked link')}>
                      <ClipboardCopy className="h-3.5 w-3.5" />
                      Copy
                    </Button>
                    <Button size="sm" variant="ghost" asChild>
                      <a href={lastLaunch.url} target="_blank" rel="noreferrer noopener">
                        <ExternalLink className="h-3.5 w-3.5" />
                        Open
                      </a>
                    </Button>
                  </div>
                </div>
              ) : null}

              <RealityNote>
                Launching records the campaign link and the context that produced it. It does not post to chat —
                paste the link yourself so weekly limits and tone stay under your control.
              </RealityNote>
            </CardContent>
          </Card>

          <Panel title="Host notes" description="Autosaves as you type.">
            <Textarea
              value={session.notes}
              onChange={(event) => growth.setNotes(event.target.value)}
              placeholder="What to remember for next stream…"
              className="min-h-[120px]"
            />
          </Panel>

          <Panel title="Tonight so far" description="Counted from this session only.">
            <dl className="space-y-2 text-sm">
              {[
                ['Prompts used', stats.prompts],
                ['CTAs launched', stats.ctas],
                ['Ideas captured', stats.ideas],
                ['Polls opened', stats.polls],
                ['Total launches (all time)', totalLaunches],
              ].map(([label, value]) => (
                <div key={String(label)} className="flex items-center justify-between">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <Button
              variant="ghost"
              size="sm"
              className="mt-3 w-full justify-start px-0 text-muted-foreground"
              onClick={() => {
                growth.endSession();
                toast.success('Session archived in local storage.');
              }}
            >
              <Trash2 className="h-4 w-4" />
              Close out this session
            </Button>
          </Panel>
        </div>
      </div>
    </div>
  );
}
