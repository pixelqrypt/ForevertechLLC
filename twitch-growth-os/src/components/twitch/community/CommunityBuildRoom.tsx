import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CheckCircle2,
  Lightbulb,
  Merge,
  Plus,
  ThumbsDown,
  ThumbsUp,
  Vote,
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
import { Progress } from '@/components/ui/progress';
import { EmptyState } from '@/components/ui/empty-state';
import type { GrowthStore } from '@/lib/growth/state';
import type { Idea } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { Panel, RealityNote, SectionHeading, Stat } from '../shared/shared';

const CATEGORIES: Idea['category'][] = ['frontend', 'backend', 'tracking', 'design', 'content', 'other'];

export function CommunityBuildRoom({ growth }: { growth: GrowthStore }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<Idea['category']>('frontend');
  const [filter, setFilter] = useState<'active' | 'all' | 'promoted'>('active');
  const [mergeTargets, setMergeTargets] = useState<Record<string, string>>({});

  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);

  const visibleIdeas = useMemo(() => {
    const list = filter === 'all' ? growth.ideas : growth.ideas.filter((idea) =>
      filter === 'promoted' ? idea.status === 'promoted' : idea.status !== 'promoted' && idea.status !== 'archived',
    );
    return list;
  }, [filter, growth.ideas]);

  const stats = useMemo(
    () => ({
      open: growth.ideas.filter((idea) => idea.status === 'new').length,
      promoted: growth.ideas.filter((idea) => idea.status === 'promoted').length,
      openPolls: growth.polls.filter((poll) => poll.status === 'open').length,
    }),
    [growth.ideas, growth.polls],
  );

  function handleAddIdea() {
    if (!title.trim()) {
      toast.error('Give the idea a title.');
      return;
    }
    growth.addIdea({
      sessionId: growth.activeSessionId,
      title: title.trim(),
      description: description.trim(),
      category,
    });
    setTitle('');
    setDescription('');
    toast.success('Idea captured — the session timeline has it.');
  }

  function handleCreatePoll() {
    const options = pollOptions.map((option) => option.trim()).filter(Boolean);
    if (!pollQuestion.trim() || options.length < 2) {
      toast.error('A poll needs a question and at least two options.');
      return;
    }
    const id = growth.createPoll(pollQuestion, options);
    if (id) {
      setPollQuestion('');
      setPollOptions(['', '']);
      toast.success('Poll opened. Record votes from chat as they come in.');
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Community build room"
        description="Chat ideas become voted, categorised work items — and the winners become real backlog entries."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="New ideas" value={stats.open} hint="not yet promoted" />
        <Stat label="Promoted" value={stats.promoted} hint="in the ops board" tone="positive" />
        <Stat label="Open polls" value={stats.openPolls} hint="accepting votes" />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Lightbulb className="h-4 w-4" />
              Capture an idea
            </CardTitle>
            <CardDescription>
              Type it as the viewer said it. Votes are recorded by you from chat, so nothing is inferred.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="idea-title">Idea</Label>
                <Input
                  id="idea-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Add a price filter to the gallery"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="idea-category">Category</Label>
                <Select value={category} onValueChange={(value) => setCategory(value as Idea['category'])}>
                  <SelectTrigger id="idea-category">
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
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="idea-description">Detail (optional)</Label>
              <Textarea
                id="idea-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Viewer said the gallery is hard to scan past 40 items…"
                className="min-h-[72px]"
              />
            </div>
            <Button onClick={handleAddIdea}>
              <Plus className="h-4 w-4" />
              Add to board
            </Button>
          </CardContent>
        </Card>

        <Panel
          title="Priority scoring"
          description="Votes feed the backlog priority, so a popular idea is not buried."
        >
          <ul className="space-y-2 text-sm">
            <li className="flex justify-between">
              <span className="text-muted-foreground">0–1 votes</span>
              <Badge variant="outline">low</Badge>
            </li>
            <li className="flex justify-between">
              <span className="text-muted-foreground">2–4 votes</span>
              <Badge variant="secondary">medium</Badge>
            </li>
            <li className="flex justify-between">
              <span className="text-muted-foreground">5+ votes</span>
              <Badge>high</Badge>
            </li>
          </ul>
          <div className="mt-3">
            <RealityNote>
              Votes are host-recorded, not scraped from chat. Automatic tallying needs a chat bot with a token and a
              message parser, which is a backend concern.
            </RealityNote>
          </div>
        </Panel>
      </div>

      <Panel
        title="Idea board"
        description="Merge duplicates so the backlog reflects one request, not five."
        actions={
          <Select value={filter} onValueChange={(value) => setFilter(value as typeof filter)}>
            <SelectTrigger className="h-9 w-[150px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="promoted">Promoted</SelectItem>
              <SelectItem value="all">All</SelectItem>
            </SelectContent>
          </Select>
        }
      >
        {visibleIdeas.length === 0 ? (
          <EmptyState
            title="No ideas here yet"
            description="Capture the next one chat drops — it takes a title and a category."
            icon={<Lightbulb className="h-8 w-8" />}
          />
        ) : (
          <ul className="grid gap-2 md:grid-cols-2">
            {visibleIdeas.map((idea) => (
              <li key={idea.id} className="space-y-2 rounded-md border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold">{idea.title}</p>
                    {idea.description ? (
                      <p className="text-xs text-muted-foreground">{idea.description}</p>
                    ) : null}
                  </div>
                  <Badge variant="outline" className="shrink-0 text-[10px] uppercase">
                    {idea.category}
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => growth.voteIdea(idea.id, 1)}>
                    <ThumbsUp className="h-3.5 w-3.5" />
                    {idea.votes}
                  </Button>
                  <Button size="sm" variant="ghost" className="h-7 px-2" onClick={() => growth.voteIdea(idea.id, -1)}>
                    <ThumbsDown className="h-3.5 w-3.5" />
                  </Button>
                  {idea.status === 'promoted' ? (
                    <Badge className="gap-1 text-[10px]">
                      <CheckCircle2 className="h-3 w-3" />
                      Promoted
                    </Badge>
                  ) : null}
                  {idea.status === 'grouped' ? (
                    <Badge variant="secondary" className="text-[10px]">
                      Merged
                    </Badge>
                  ) : null}
                </div>

                {idea.status !== 'promoted' ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Select
                      value={mergeTargets[idea.id]}
                      onValueChange={(value) => setMergeTargets((previous) => ({ ...previous, [idea.id]: value }))}
                    >
                      <SelectTrigger className="h-7 w-[150px] text-xs">
                        <SelectValue placeholder="Merge into…" />
                      </SelectTrigger>
                      <SelectContent>
                        {growth.ideas
                          .filter((other) => other.id !== idea.id && other.status !== 'grouped')
                          .map((other) => (
                            <SelectItem key={other.id} value={other.id}>
                              {other.title.slice(0, 32)}
                            </SelectItem>
                          ))}
                      </SelectContent>
                    </Select>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2"
                      disabled={!mergeTargets[idea.id]}
                      onClick={() => {
                        const target = mergeTargets[idea.id];
                        if (!target) return;
                        growth.mergeIdeas(idea.id, target);
                        toast.success('Merged — votes moved to the target idea.');
                      }}
                    >
                      <Merge className="h-3.5 w-3.5" />
                      Merge
                    </Button>
                    <Button
                      size="sm"
                      className="h-7 px-2"
                      onClick={() => {
                        growth.promoteIdea(idea.id);
                        toast.success('Promoted to the ops board.');
                      }}
                    >
                      <ArrowUpRight className="h-3.5 w-3.5" />
                      Promote
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Vote className="h-4 w-4" />
              Open a poll
            </CardTitle>
            <CardDescription>Two options minimum. Close it when chat has answered.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="poll-question">Question</Label>
              <Input
                id="poll-question"
                value={pollQuestion}
                onChange={(event) => setPollQuestion(event.target.value)}
                placeholder="What should we build next?"
              />
            </div>
            {pollOptions.map((option, index) => (
              <div key={index} className="space-y-1.5">
                <Label htmlFor={`poll-option-${index}`} className="text-xs">
                  Option {index + 1}
                </Label>
                <Input
                  id={`poll-option-${index}`}
                  value={option}
                  onChange={(event) =>
                    setPollOptions((previous) => previous.map((entry, i) => (i === index ? event.target.value : entry)))
                  }
                  placeholder={index === 0 ? 'Price filter' : 'Wishlist'}
                />
              </div>
            ))}
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPollOptions((previous) => [...previous, ''])}
                disabled={pollOptions.length >= 5}
              >
                <Plus className="h-4 w-4" />
                Option
              </Button>
              <Button size="sm" onClick={handleCreatePoll}>
                Open poll
              </Button>
            </div>
          </CardContent>
        </Card>

        <div className="space-y-4 lg:col-span-2">
          {growth.polls.length === 0 ? (
            <EmptyState
              title="No polls yet"
              description="Open one when two ideas are close and let chat decide."
              icon={<Vote className="h-8 w-8" />}
            />
          ) : (
            growth.polls.slice(0, 6).map((poll) => {
              const total = poll.options.reduce((sum, option) => sum + option.votes, 0);
              const leader = [...poll.options].sort((a, b) => b.votes - a.votes)[0];
              return (
                <Card key={poll.id}>
                  <CardHeader className="pb-2">
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle className="text-base">{poll.question}</CardTitle>
                      <Badge variant={poll.status === 'open' ? 'default' : 'outline'}>
                        {poll.status === 'open' ? 'Open' : 'Closed'}
                      </Badge>
                    </div>
                    <CardDescription>
                      {total} vote{total === 1 ? '' : 's'}
                      {poll.status === 'closed' && total > 0 ? ` · winner: ${leader.label}` : ''}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {poll.options.map((option) => {
                      const share = total > 0 ? Math.round((option.votes / total) * 100) : 0;
                      return (
                        <div key={option.key} className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-sm">
                            <span>{option.label}</span>
                            <span className="tabular-nums text-muted-foreground">
                              {option.votes} · {share}%
                            </span>
                          </div>
                          <Progress value={share} className="h-2" />
                        </div>
                      );
                    })}
                    {poll.status === 'open' ? (
                      <div className="flex flex-wrap gap-1.5">
                        {poll.options.map((option) => (
                          <Button
                            key={option.key}
                            size="sm"
                            variant="outline"
                            onClick={() => growth.castVote(poll.id, option.key)}
                          >
                            +1 {option.label}
                          </Button>
                        ))}
                        <Button size="sm" variant="ghost" onClick={() => growth.closePoll(poll.id)}>
                          Close poll
                        </Button>
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
