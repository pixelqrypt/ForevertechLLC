import { useMemo, useState } from 'react';
import {
  ClipboardCopy,
  ExternalLink,
  Link2,
  Plus,
  Radio,
  Target,
  TrendingUp,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EmptyState } from '@/components/ui/empty-state';
import type { GrowthStore } from '@/lib/growth/state';
import { buildTrackedUrl, summarizeLaunches } from '@/lib/growth/funnel';
import { CTA_LIBRARY, SITE_ORIGIN } from '@/lib/growth/defaults';
import type { CtaKind } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { Panel, RealityNote, SectionHeading, Stat } from '../shared/shared';

const KIND_LABELS: Record<CtaKind, string> = {
  'start-creating': 'Start creating',
  'browse-gallery': 'Browse gallery',
  product: 'Product',
  custom: 'Custom',
};

export function FunnelConsole({ growth }: { growth: GrowthStore }) {
  const [context, setContext] = useState('');
  const [lastLink, setLastLink] = useState<{ name: string; url: string } | null>(null);
  const [draft, setDraft] = useState({ name: '', destination: `${SITE_ORIGIN}/`, kind: 'start-creating' as CtaKind });
  const [destinationEdits, setDestinationEdits] = useState<Record<string, string>>({});

  const launches = useMemo(
    () => growth.ctas.flatMap((cta) => cta.launches).sort((a, b) => b.at - a.at),
    [growth.ctas],
  );
  const stats = useMemo(() => summarizeLaunches(launches), [launches]);
  const totalLaunches = launches.length;
  const topCta = [...stats].sort((a, b) => b.launches - a.launches)[0];
  const topName = topCta ? growth.ctas.find((cta) => cta.id === topCta.ctaId)?.name ?? '—' : '—';
  const sessionsReached = new Set(launches.map((launch) => launch.sessionId ?? 'none')).size;

  function handleLaunch(ctaId: string) {
    const cta = growth.ctas.find((entry) => entry.id === ctaId);
    if (!cta) return;
    const url = growth.launchCta(ctaId, context);
    if (!url) {
      toast.error('Could not build a tracked link.');
      return;
    }
    setLastLink({ name: cta.name, url });
    toast.success('Tracked link ready — copy it into chat.');
  }

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.error('Clipboard is blocked in this browser.');
    }
  }

  function handleAddCta() {
    if (!draft.name.trim()) {
      toast.error('Name the campaign.');
      return;
    }
    const path = draft.destination.trim() || `${SITE_ORIGIN}/`;
    growth.addCta({
      name: draft.name.trim(),
      destination: path,
      kind: draft.kind,
      path,
      sourceContext: '',
    });
    setDraft({ name: '', destination: `${SITE_ORIGIN}/`, kind: 'start-creating' });
    toast.success('Campaign added.');
  }

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Funnel console"
        description="Every CTA is a tagged link you can attribute back to the stream, the session and the prompt that produced it."
        actions={
          <Badge variant="outline" className="gap-1.5">
            <Link2 className="h-3 w-3" />
            {growth.ctas.length} campaigns
          </Badge>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Launches" value={totalLaunches} hint="recorded in this browser" />
        <Stat label="Sessions reached" value={sessionsReached} hint="where a CTA was launched" />
        <Stat label="Top campaign" value={<span className="text-base">{topName}</span>} hint={topCta ? `${topCta.launches} launches` : 'no launches yet'} />
        <Stat
          label="Destinations live"
          value={growth.ctas.filter((cta) => cta.destination.includes('pixelqrypt.com')).length}
          hint={`all pointing at ${SITE_ORIGIN.replace('https://', '')}`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Target className="h-4 w-4" />
              Campaign library
            </CardTitle>
            <CardDescription>
              Launch records the moment and builds the tagged URL. Posting into chat stays manual.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="funnel-context" className="text-xs">
                Context for this launch
              </Label>
              <Input
                id="funnel-context"
                value={context}
                onChange={(event) => setContext(event.target.value)}
                placeholder="e.g. “just revealed the gallery rebuild”"
                className="h-9"
              />
            </div>

            <ul className="space-y-3">
              {growth.ctas.map((cta) => {
                const summary = stats.find((entry) => entry.ctaId === cta.id);
                const destination = destinationEdits[cta.id] ?? cta.destination;
                return (
                  <li key={cta.id} className="space-y-2 rounded-md border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold">{cta.name}</p>
                        <p className="text-xs text-muted-foreground">{cta.sourceContext || 'No usage note yet.'}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className="text-[10px] uppercase">
                          {KIND_LABELS[cta.kind]}
                        </Badge>
                        <Badge variant="secondary">{summary?.launches ?? 0} launches</Badge>
                      </div>
                    </div>

                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input
                        value={destination}
                        onChange={(event) =>
                          setDestinationEdits((previous) => ({ ...previous, [cta.id]: event.target.value }))
                        }
                        className="h-9 font-mono text-xs"
                        aria-label={`Destination for ${cta.name}`}
                      />
                      <div className="flex gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            growth.updateCta(cta.id, { destination });
                            const url = buildTrackedUrl(
                              { destination, name: cta.name, kind: cta.kind },
                              { sessionId: growth.activeSessionId, prompt: context, channel: growth.credentials?.login },
                            );
                            copy(url, 'Preview link');
                          }}
                        >
                          <ClipboardCopy className="h-3.5 w-3.5" />
                          Preview
                        </Button>
                        <Button size="sm" onClick={() => handleLaunch(cta.id)}>
                          <Radio className="h-3.5 w-3.5" />
                          Launch
                        </Button>
                      </div>
                    </div>

                    {summary && summary.byPrompt.length > 0 ? (
                      <p className="text-xs text-muted-foreground">
                        Best context:{' '}
                        {summary.byPrompt.map((entry) => `${entry.prompt} (${entry.count})`).join(' · ')}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>

            {lastLink ? (
              <div className="space-y-1 rounded-md border border-primary/30 bg-primary/5 p-3">
                <p className="text-xs font-medium">Tracked link · {lastLink.name}</p>
                <p className="break-all font-mono text-[11px] text-muted-foreground">{lastLink.url}</p>
                <div className="flex gap-1.5 pt-1">
                  <Button size="sm" variant="outline" onClick={() => copy(lastLink.url, 'Tracked link')}>
                    <ClipboardCopy className="h-3.5 w-3.5" />
                    Copy link
                  </Button>
                  <Button size="sm" variant="ghost" asChild>
                    <a href={lastLink.url} target="_blank" rel="noreferrer noopener">
                      <ExternalLink className="h-3.5 w-3.5" />
                      Open
                    </a>
                  </Button>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Panel
            title="Add a campaign"
            description={`Starts at ${SITE_ORIGIN.replace('https://', '')}. Point it at any real route.`}
          >
            <div className="space-y-2">
              <Input
                value={draft.name}
                onChange={(event) => setDraft((previous) => ({ ...previous, name: event.target.value }))}
                placeholder="Campaign name"
                className="h-9"
              />
              <Select
                value={draft.kind}
                onValueChange={(value) => setDraft((previous) => ({ ...previous, kind: value as CtaKind }))}
              >
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {CTA_LIBRARY.map((template) => (
                    <SelectItem key={template.kind} value={template.kind}>
                      {template.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                value={draft.destination}
                onChange={(event) => setDraft((previous) => ({ ...previous, destination: event.target.value }))}
                placeholder={`${SITE_ORIGIN}/`}
                className="h-9 font-mono text-xs"
              />
              <Button size="sm" className="w-full" onClick={handleAddCta}>
                <Plus className="h-4 w-4" />
                Add campaign
              </Button>
            </div>
          </Panel>

          <Panel title="Attribution, honestly" description="What these numbers can and cannot tell you.">
            <RealityNote>
              A launch is recorded here, and the link carries <code>utm_source=twitch</code>,{' '}
              <code>utm_campaign</code>, <code>utm_content=session-…</code> and <code>utm_term=prompt</code>. Your
              site analytics can therefore attribute visits to a session and prompt. This app cannot count clicks
              itself: that needs a redirect endpoint that logs the hit before forwarding, which is a backend task.
            </RealityNote>
          </Panel>

          <Panel title="Recent launches" description="Newest first.">
            {launches.length === 0 ? (
              <EmptyState title="No launches yet" description="Launch a campaign and it appears here." />
            ) : (
              <ul className="space-y-2">
                {launches.slice(0, 8).map((launch) => {
                  const cta = growth.ctas.find((entry) => entry.id === launch.ctaId);
                  return (
                    <li key={launch.id} className="rounded-md border px-2 py-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium">{cta?.name ?? 'Removed campaign'}</span>
                        <span className="tabular-nums text-muted-foreground">
                          {new Date(launch.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        </span>
                      </div>
                      {launch.sourcePrompt ? (
                        <p className="text-muted-foreground">{launch.sourcePrompt}</p>
                      ) : null}
                      <button
                        type="button"
                        className="mt-1 flex items-center gap-1 text-[11px] text-primary hover:underline"
                        onClick={() => copy(launch.url, 'Link')}
                      >
                        <TrendingUp className="h-3 w-3" />
                        Copy tracked URL
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
