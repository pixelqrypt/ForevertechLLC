import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Github,
  ListChecks,
  Plus,
  Rocket,
  Server,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Progress } from '@/components/ui/progress';
import { EmptyState } from '@/components/ui/empty-state';
import type { GrowthStore } from '@/lib/growth/state';
import type { BacklogItem, Idea } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { Panel, RealityNote, SectionHeading, Stat } from '../shared/shared';
import { CloudSyncCard } from './CloudSyncCard';

const COLUMNS: { key: BacklogItem['status']; label: string }[] = [
  { key: 'todo', label: 'To do' },
  { key: 'doing', label: 'In progress' },
  { key: 'shipped', label: 'Shipped' },
];

const CATEGORIES: Idea['category'][] = ['frontend', 'backend', 'tracking', 'design', 'content', 'other'];

export function OpsBoard({ growth }: { growth: GrowthStore }) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<Idea['category']>('frontend');
  const [priority, setPriority] = useState<BacklogItem['priority']>('medium');
  const [issueDrafts, setIssueDrafts] = useState<Record<string, string>>({});

  const counts = useMemo(
    () => ({
      todo: growth.backlog.filter((item) => item.status === 'todo').length,
      doing: growth.backlog.filter((item) => item.status === 'doing').length,
      shipped: growth.backlog.filter((item) => item.status === 'shipped').length,
      linked: growth.backlog.filter((item) => item.githubIssueUrl.trim()).length,
    }),
    [growth.backlog],
  );

  const session = growth.activeSession;
  const agendaDone = session ? session.agenda.filter((item) => item.done).length : 0;
  const agendaTotal = session ? session.agenda.length : 0;

  function handleAdd() {
    if (!title.trim()) {
      toast.error('Give the work item a title.');
      return;
    }
    growth.addBacklogItem({
      title: title.trim(),
      description: '',
      category,
      priority,
      status: 'todo',
      sourceIdeaId: null,
      githubIssueUrl: '',
    });
    setTitle('');
    toast.success('Added to the backlog.');
  }

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Ops board"
        description="The public build queue: what chat asked for, what is being built, and what shipped."
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="To do" value={counts.todo} />
        <Stat label="In progress" value={counts.doing} tone="warning" />
        <Stat label="Shipped" value={counts.shipped} tone="positive" />
        <Stat label="Issues linked" value={counts.linked} hint={`${growth.backlog.length} total items`} />
      </div>

      <CloudSyncCard growth={growth} />

      <Panel title="Add work" description="Promote from the build room for traceability, or add directly here.">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-1.5">
            <Label htmlFor="backlog-title">Title</Label>
            <Input
              id="backlog-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Add price filter to gallery"
            />
          </div>
          <div className="w-full space-y-1.5 sm:w-40">
            <Label htmlFor="backlog-category">Category</Label>
            <Select value={category} onValueChange={(value) => setCategory(value as Idea['category'])}>
              <SelectTrigger id="backlog-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CATEGORIES.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="w-full space-y-1.5 sm:w-36">
            <Label htmlFor="backlog-priority">Priority</Label>
            <Select value={priority} onValueChange={(value) => setPriority(value as BacklogItem['priority'])}>
              <SelectTrigger id="backlog-priority">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {['low', 'medium', 'high'].map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button onClick={handleAdd}>
            <Plus className="h-4 w-4" />
            Add
          </Button>
        </div>
      </Panel>

      {growth.backlog.length === 0 ? (
        <EmptyState
          title="Backlog is empty"
          description="Promote an idea from the build room, or add the first work item above."
          icon={<ListChecks className="h-8 w-8" />}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {COLUMNS.map((column) => {
            const items = growth.backlog.filter((item) => item.status === column.key);
            return (
              <Card key={column.key} className="flex flex-col">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between text-sm">
                    {column.label}
                    <Badge variant="outline">{items.length}</Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex-1 space-y-2">
                  {items.length === 0 ? (
                    <p className="rounded-md border border-dashed px-2 py-6 text-center text-xs text-muted-foreground">
                      Nothing here
                    </p>
                  ) : (
                    items.map((item) => {
                      const issueValue = issueDrafts[item.id] ?? item.githubIssueUrl;
                      return (
                        <div key={item.id} className="space-y-2 rounded-md border p-2.5">
                          <p className="text-sm font-medium">{item.title}</p>
                          {item.description ? (
                            <p className="text-xs text-muted-foreground">{item.description}</p>
                          ) : null}
                          <div className="flex flex-wrap items-center gap-1">
                            <Badge variant="outline" className="text-[10px] uppercase">
                              {item.category}
                            </Badge>
                            <Badge
                              variant={item.priority === 'high' ? 'default' : 'secondary'}
                              className="text-[10px] uppercase"
                            >
                              {item.priority}
                            </Badge>
                            {item.sourceIdeaId ? (
                              <Badge variant="outline" className="text-[10px]">
                                from chat
                              </Badge>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Input
                              value={issueValue}
                              onChange={(event) =>
                                setIssueDrafts((previous) => ({ ...previous, [item.id]: event.target.value }))
                              }
                              placeholder="GitHub issue URL"
                              className="h-7 text-xs"
                              aria-label={`GitHub issue for ${item.title}`}
                            />
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2"
                              onClick={() => {
                                growth.updateBacklogItem(item.id, { githubIssueUrl: issueValue.trim() });
                                toast.success(issueValue.trim() ? 'Issue linked.' : 'Issue link cleared.');
                              }}
                            >
                              <Github className="h-3.5 w-3.5" />
                            </Button>
                            {issueValue.trim() ? (
                              <Button size="icon" variant="ghost" className="h-7 w-7" asChild>
                                <a href={issueValue.trim()} target="_blank" rel="noreferrer noopener" aria-label="Open issue">
                                  <ExternalLink className="h-3.5 w-3.5" />
                                </a>
                              </Button>
                            ) : null}
                          </div>

                          <Select
                            value={item.status}
                            onValueChange={(value) =>
                              growth.updateBacklogItem(item.id, { status: value as BacklogItem['status'] })
                            }
                          >
                            <SelectTrigger className="h-7 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {COLUMNS.map((option) => (
                                <SelectItem key={option.key} value={option.key}>
                                  {option.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      );
                    })
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Session progress" description="Show this back to chat so they see follow-through.">
          {session ? (
            <div className="space-y-3">
              <div>
                <div className="mb-1 flex items-center justify-between text-sm">
                  <span>{session.title}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {agendaDone}/{agendaTotal}
                  </span>
                </div>
                <Progress value={agendaTotal > 0 ? (agendaDone / agendaTotal) * 100 : 0} className="h-2" />
              </div>
              <ul className="space-y-1 text-xs text-muted-foreground">
                {session.agenda.map((item) => (
                  <li key={item.id} className="flex items-center gap-2">
                    <CheckCircle2
                      className={`h-3.5 w-3.5 ${item.done ? 'text-emerald-600' : 'text-muted-foreground/40'}`}
                    />
                    <span className={item.done ? 'line-through' : ''}>{item.label}</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                {session.timeline.filter((event) => event.kind === 'cta').length} CTAs ·{' '}
                {session.timeline.filter((event) => event.kind === 'idea').length} idea events ·{' '}
                {session.timeline.filter((event) => event.kind === 'poll').length} polls
              </p>
            </div>
          ) : (
            <RealityNote>Start a session in Live host mode to track progress here.</RealityNote>
          )}
        </Panel>

        <Panel title="Deploys" description="Read-only links. Status needs API tokens that belong on a server.">
          <div className="space-y-2">
            <Button variant="outline" className="w-full justify-start" asChild>
              <a href="https://vercel.com/dashboard" target="_blank" rel="noreferrer noopener">
                <Rocket className="h-4 w-4" />
                Vercel dashboard
                <ExternalLink className="ml-auto h-3.5 w-3.5" />
              </a>
            </Button>
            <Button variant="outline" className="w-full justify-start" asChild>
              <a href="https://dashboard.render.com" target="_blank" rel="noreferrer noopener">
                <Server className="h-4 w-4" />
                Render dashboard
                <ExternalLink className="ml-auto h-3.5 w-3.5" />
              </a>
            </Button>
          </div>
          <div className="mt-3 space-y-2">
            <RealityNote>
              GitHub issues are linked, not created: creating them needs a token and a server. Paste the issue URL
              after opening it, and it stays attached to the work item.
            </RealityNote>
          </div>
        </Panel>
      </div>
    </div>
  );
}
