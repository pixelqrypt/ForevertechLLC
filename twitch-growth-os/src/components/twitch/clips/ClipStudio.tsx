import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Atom,
  ClipboardCopy,
  Download,
  ExternalLink,
  Film,
  Layers,
  Loader2,
  Scissors,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Slider } from '@/components/ui/slider';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EmptyState } from '@/components/ui/empty-state';
import { Progress } from '@/components/ui/progress';
import { Input } from '@/components/ui/input';
import { formatOffset } from '@/lib/signals/analyze';
import { buildQubo, toQiskitJson, type QuboProblem } from '@/lib/quantum/qubo';
import { runQaoa } from '@/lib/quantum/qaoa';
import { toQasm3 } from '@/lib/quantum/qasm';
import { toQiskitScript } from '@/lib/quantum/qiskit';
import { planClips, plansToJson, plansToMarkdown } from '@/lib/clips/compose';
import { quantumCertificate, quantumCertificateJson } from '@/lib/clips/quantumStamp';
import { momentWeight, quantumScoresFor } from '@/lib/quantum/dimension';
import { timestampUrl } from '@/lib/sources/url';
import { studioEditorUrl } from '@/lib/youtube/api';
import { createClip, getStream, HelixError } from '@/lib/twitch/helix';
import { downloadText } from '@/lib/download';
import type {
  ClipPlan,
  Moment,
  QuantumSelection,
  SignalReport,
  TwitchCredentials,
  VideoSource,
} from '@/types/twitch-growth';
import { toast } from 'sonner';
import { Panel, RealityNote, SectionHeading, Stat } from '../shared/shared';

interface ClipStudioProps {
  report: SignalReport | null;
  credentials: TwitchCredentials | null;
  channel: string;
  sessionTitle: string;
  source: VideoSource | null;
  pinned: string[];
  plans: ClipPlan[];
  setPlans: (plans: ClipPlan[]) => void;
  onGoToSignals: () => void;
  onSeekSource: (ms: number) => void;
}

const MAX_VARIABLES = 14;

function methodLabel(selection: QuantumSelection): string {
  if (selection.method === 'qaoa') return `QAOA · ${selection.qubits} qubits · p=${selection.layers}`;
  if (selection.method === 'exact') return 'Exact search (beat the shallow circuit)';
  return 'Classical local search (too many candidates for the simulator)';
}

export function ClipStudio({
  report,
  credentials,
  channel,
  sessionTitle,
  source,
  pinned,
  plans,
  setPlans,
  onGoToSignals,
  onSeekSource,
}: ClipStudioProps) {
  const [maxClips, setMaxClips] = useState(3);
  const [gapSeconds, setGapSeconds] = useState(45);
  const [layers, setLayers] = useState(2);
  const [seed, setSeed] = useState('42');
  const [selection, setSelection] = useState<QuantumSelection | null>(null);
  const [problem, setProblem] = useState<QuboProblem | null>(null);
  const [running, setRunning] = useState(false);
  const [autoBuilt, setAutoBuilt] = useState(false);
  const [publishing, setPublishing] = useState<string | null>(null);
  const [publishingAll, setPublishingAll] = useState(false);

  const candidates = useMemo(() => {
    if (!report) return [];
    const base = pinned.length > 0 ? report.moments.filter((moment) => pinned.includes(moment.id)) : report.moments;
    return base.slice(0, MAX_VARIABLES);
  }, [pinned, report]);

  // The budget cannot exceed the number of moments there are to clip.
  const budgetMax = Math.max(1, Math.min(6, candidates.length));
  const effectiveMaxClips = Math.min(maxClips, budgetMax);

  const totals = useMemo(() => {
    const duration = plans.reduce((total, plan) => total + plan.durationS, 0);
    return {
      duration,
      compound: plans.filter((plan) => plan.compound).length,
      segments: plans.reduce((total, plan) => total + plan.segments.length, 0),
    };
  }, [plans]);

  const optimize = useCallback(
    (announce: boolean) => {
      if (!report || candidates.length === 0) return;
      try {
        const nextProblem = buildQubo(
          candidates.map((moment) => ({
            id: moment.id,
            startMs: moment.startMs,
            endMs: moment.endMs,
            // Signals that are strong and likely to travel are worth more.
            weight: momentWeight(moment),
          })),
          { maxClips: effectiveMaxClips, compoundGapMs: gapSeconds * 1_000 },
        );

        const nextSelection = runQaoa(nextProblem, {
          layers,
          shots: 512,
          seed: Number(seed) || 42,
        });

        const nextScores = quantumScoresFor(candidates.length, nextSelection);
        const stampedCandidates: Moment[] = candidates.map((moment, index) => ({
          ...moment,
          quantumScore: nextScores[index],
          quantumSelected: nextSelection.selected.includes(index),
        }));
        const subsetReport: SignalReport = {
          ...report,
          moments: stampedCandidates,
          quantum: {
            selectedIds: nextSelection.selected
              .map((index) => candidates[index]?.id)
              .filter((id): id is string => Boolean(id)),
            method: nextSelection.method,
            variables: nextSelection.variables,
            qubits: nextSelection.qubits,
            layers: nextSelection.layers,
            energy: nextSelection.energy,
            exactEnergy: nextSelection.exactEnergy,
            bitstring: nextSelection.bitstring,
            elapsedMs: nextSelection.elapsedMs,
            seed: nextSelection.seed,
          },
        };
        const nextPlans = planClips(subsetReport, nextSelection, {
          channel: channel || credentials?.login,
          sessionTitle,
          compoundGapMs: gapSeconds * 1_000,
        });

        setProblem(nextProblem);
        setSelection(nextSelection);
        setPlans(nextPlans);
        setAutoBuilt(true);

        if (announce) {
          toast.success(
            `Selected ${nextSelection.selected.length} of ${candidates.length} moments → ${nextPlans.length} clip plan(s).`,
          );
        }
      } catch (error) {
        if (announce) {
          toast.error(error instanceof Error ? error.message : 'Optimisation failed.');
        }
      }
    },
    [
      candidates,
      channel,
      credentials?.login,
      effectiveMaxClips,
      gapSeconds,
      layers,
      report,
      seed,
      sessionTitle,
      setPlans,
    ],
  );

  // Build the clip set and captions again whenever Signals finds new moments or
  // a setting changes, so no extra button press is needed after an analysis.
  useEffect(() => {
    if (!report || candidates.length === 0) return;
    const timer = window.setTimeout(() => optimize(false), 80);
    return () => window.clearTimeout(timer);
  }, [optimize, report, candidates]);

  function handleOptimize() {
    if (!report || candidates.length === 0) {
      toast.error('Detect moments in Signals first.');
      return;
    }
    setRunning(true);
    // Defer so the spinner paints before the statevector simulator blocks.
    window.setTimeout(() => {
      optimize(true);
      setRunning(false);
    }, 30);
  }

  async function handlePublishAll() {
    if (!credentials?.userId) {
      toast.error('Connect Twitch before publishing clips.');
      return;
    }
    const pendingPlans = plans.filter((plan) => !plan.published);
    if (pendingPlans.length === 0) {
      toast.info('Every clip plan already has a Twitch clip.');
      return;
    }
    setPublishingAll(true);
    try {
      const stream = await getStream(channel || credentials.login, credentials);
      if (!stream) {
        toast.error('Channel is offline. Twitch can only clip a live broadcast, not a past VOD.');
        return;
      }
      let created = 0;
      let nextPlans = [...plans];
      for (const plan of pendingPlans) {
        const clip = await createClip(credentials.userId, credentials);
        nextPlans = nextPlans.map((entry) =>
          entry.id === plan.id
            ? {
                ...entry,
                published: { clipId: clip.id, editUrl: clip.editUrl, createdAt: Date.now() },
              }
            : entry,
        );
        setPlans(nextPlans);
        created += 1;
      }
      toast.success(
        `Created ${created} Twitch clip(s). Each one captures the live moment when it was made.`,
      );
    } catch (error) {
      toast.error(error instanceof HelixError ? error.message : 'Clip publishing failed.');
    } finally {
      setPublishingAll(false);
    }
  }

  async function handleCreateClip(plan: ClipPlan) {
    if (!credentials?.userId) {
      toast.error('Connect Twitch before creating clips.');
      return;
    }
    setPublishing(plan.id);
    try {
      const stream = await getStream(channel || credentials.login, credentials);
      if (!stream) {
        toast.error('Channel is offline. Twitch can only clip a live broadcast, not a past VOD.');
        return;
      }
      const clip = await createClip(credentials.userId, credentials);
      setPlans(
        plans.map((entry) =>
          entry.id === plan.id
            ? {
                ...entry,
                published: { clipId: clip.id, editUrl: clip.editUrl, createdAt: Date.now() },
              }
            : entry,
        ),
      );
      toast.success('Clip created on Twitch — it captures the live moment, not the past timestamp.');
    } catch (error) {
      toast.error(error instanceof HelixError ? error.message : 'Clip creation failed.');
    } finally {
      setPublishing(null);
    }
  }

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(`${label} copied`);
    } catch {
      toast.error('Clipboard is blocked in this browser.');
    }
  }

  if (!report || report.moments.length === 0) {
    return (
      <div className="space-y-6">
        <SectionHeading
          title="Clip studio"
          description="Turn chat moments into clip plans — including compound clips that weave several moments together."
        />
        <EmptyState
          title="No moments to clip yet"
          description="Capture live chat or load a log in Signals, then analyse it. Clip plans are only built from detected moments."
          icon={<Scissors className="h-8 w-8" />}
          action={
            <Button onClick={onGoToSignals} variant="outline">
              Go to Signals
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Clip studio"
        description="Auto-builds the clip set and captions as soon as Signals finds moments: a QUBO solved by QAOA picks the moments, compounds nearby ones, writes every caption from real chat, and stamps every plan with its quantum score."
        actions={
          <Badge variant="outline" className="gap-1.5">
            <Atom className="h-3 w-3" />
            {candidates.length} candidate moment{candidates.length === 1 ? '' : 's'}
          </Badge>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Selection problem</CardTitle>
            <CardDescription>
              One binary variable per moment. The solver maximises signal quality while forbidding overlapping
              clips and capping how many you publish.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-2">
                <Label className="text-xs">Clips wanted · {effectiveMaxClips}</Label>
                <Slider
                  value={[effectiveMaxClips]}
                  min={1}
                  max={budgetMax}
                  step={1}
                  onValueChange={([value]) => setMaxClips(value)}
                />
              </div>
              <div className="space-y-2">
                <Label className="text-xs">Compound gap</Label>
                <Select value={String(gapSeconds)} onValueChange={(value) => setGapSeconds(Number(value))}>
                  <SelectTrigger className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[0, 15, 30, 45, 90].map((seconds) => (
                      <SelectItem key={seconds} value={String(seconds)}>
                        {seconds === 0 ? 'Never compound' : `≤ ${seconds}s apart`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label className="text-xs">QAOA layers · p={layers}</Label>
                <Slider
                  value={[layers]}
                  min={1}
                  max={4}
                  step={1}
                  onValueChange={([value]) => setLayers(value)}
                />
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div className="w-28 space-y-1.5">
                <Label htmlFor="seed" className="text-xs">
                  Seed
                </Label>
                <Input
                  id="seed"
                  value={seed}
                  onChange={(event) => setSeed(event.target.value.replace(/[^0-9]/g, ''))}
                  className="h-9"
                />
              </div>
              <Button onClick={handleOptimize} disabled={running}>
                {running ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                {running ? 'Optimising…' : 'Re-optimise clip set'}
              </Button>
              <span className="text-xs text-muted-foreground">
                {autoBuilt
                  ? 'Plans and captions rebuilt automatically from the latest chat analysis. Same seed and inputs give the same result.'
                  : 'Runs locally in this tab — same seed and inputs give the same result.'}
              </span>
            </div>

            {selection ? (
              <div className="space-y-3 rounded-lg border bg-muted/30 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="secondary" className="gap-1">
                    <Atom className="h-3 w-3" />
                    {methodLabel(selection)}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {selection.selected.length}/{selection.variables} selected · energy {selection.energy.toFixed(2)}
                    {selection.exactEnergy !== undefined && selection.method === 'qaoa'
                      ? ` · exact optimum ${selection.exactEnergy.toFixed(2)}`
                      : ''}
                    {' · '}
                    {selection.elapsedMs.toFixed(0)}ms
                  </span>
                </div>
                {selection.bitstring ? (
                  <p className="font-mono text-xs text-muted-foreground">measured |{selection.bitstring}⟩</p>
                ) : null}
                <RealityNote>
                  QAOA is simulated with a statevector on {selection.qubits ?? 0} qubits in this browser — there is
                  no quantum hardware behind a static site. Each moment’s quantum score is the QAOA probability
                  that its bit measures as 1; every clip plan carries that stamp. The circuit is Qiskit-compatible:
                  export it below and run the identical problem on IBM Quantum.
                </RealityNote>
              </div>
            ) : (
              <RealityNote>
                Press Optimise to build the QUBO and solve it. With up to 14 candidates the browser runs a real QAOA
                statevector simulation and also checks the exact optimum, so the plan you get is never worse than a
                brute-force search.
              </RealityNote>
            )}
          </CardContent>
        </Card>

        <Panel title="Quantum export" description="Take the same problem to real hardware.">
          {problem ? (
            <div className="space-y-2">
              <Button
                className="w-full justify-start"
                variant="outline"
                size="sm"
                onClick={() =>
                  copy(
                    toQasm3(problem, { layers, gamma: selection?.gamma, beta: selection?.beta }),
                    'OpenQASM 3 circuit',
                  )
                }
              >
                <ClipboardCopy className="h-4 w-4" />
                Copy OpenQASM 3
              </Button>
              <Button
                className="w-full justify-start"
                variant="outline"
                size="sm"
                onClick={() =>
                  downloadText(
                    'clip-selection.qasm',
                    toQasm3(problem, { layers, gamma: selection?.gamma, beta: selection?.beta }),
                    'text/plain',
                  )
                }
              >
                <Download className="h-4 w-4" />
                Download .qasm
              </Button>
              <Button
                className="w-full justify-start"
                variant="outline"
                size="sm"
                onClick={() =>
                  downloadText(
                    'pixelclip-qaoa.py',
                    toQiskitScript(problem, {
                      layers,
                      gamma: selection?.gamma,
                      beta: selection?.beta,
                      shots: 1024,
                    }),
                    'text/x-python',
                  )
                }
              >
                <Download className="h-4 w-4" />
                Download Qiskit script (.py)
              </Button>
              <Button
                className="w-full justify-start"
                variant="outline"
                size="sm"
                onClick={() => copy(toQiskitJson(problem), 'QUBO JSON')}
              >
                <ClipboardCopy className="h-4 w-4" />
                Copy QUBO JSON
              </Button>
              <RealityNote>
                The Python script embeds this exact circuit and QUBO. It runs locally with{' '}
                <code>qiskit-aer</code>, or on IBM Quantum with your own{' '}
                <code>QISKIT_IBM_TOKEN</code> and instance CRN. This site holds no IBM credentials and does not
                submit hardware jobs itself; the .qasm and QUBO JSON are there too for your own Qiskit flow.
              </RealityNote>
            </div>
          ) : (
            <RealityNote>Optimise once to generate the circuit for this session.</RealityNote>
          )}
        </Panel>
      </div>

      {plans.length > 0 ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Clip plans" value={plans.length} hint={`${totals.compound} compound`} />
            <Stat label="Segments" value={totals.segments} hint="timeline pieces to cut" />
            <Stat label="Total runtime" value={`${totals.duration}s`} hint="sum of all segments" />
            <Stat
              label="Best momentum"
              value={Math.max(...plans.map((plan) => plan.trendScore))}
              hint="out of 100"
              tone="positive"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                copy(
                  plans.map((plan) => `${plan.title}\n\n${plan.caption}`).join('\n\n———\n\n'),
                  'All captions',
                )
              }
            >
              <ClipboardCopy className="h-4 w-4" />
              Copy all captions
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                downloadText(
                  'clip-plan.md',
                  plansToMarkdown(plans, {
                    channel: channel || credentials?.login,
                    sessionTitle,
                    source,
                  }),
                  'text/markdown',
                )
              }
            >
              <Download className="h-4 w-4" />
              Download plan (.md)
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => downloadText('clip-plan.json', plansToJson(plans), 'application/json')}
            >
              <Download className="h-4 w-4" />
              Download JSON
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                downloadText(
                  'quantum-stamps.json',
                  JSON.stringify(plans.map((plan) => quantumCertificate(plan)), null, 2),
                  'application/json',
                )
              }
            >
              <Atom className="h-4 w-4" />
              Download quantum stamps
            </Button>
            {source?.kind === 'youtube' ? null : (
              <Button
                size="sm"
                onClick={() => void handlePublishAll()}
                disabled={
                  publishingAll ||
                  !credentials?.userId ||
                  plans.every((plan) => Boolean(plan.published))
                }
                title={
                  credentials?.userId
                    ? 'Creates a Twitch clip for every plan that has none yet, at the live moment you press it'
                    : 'Connect Twitch to enable'
                }
              >
                {publishingAll ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <UploadCloud className="h-4 w-4" />
                )}
                Publish all to Twitch
              </Button>
            )}
          </div>

          <div className="space-y-3">
            {plans.map((plan) => (
              <Card key={plan.id}>
                <CardHeader className="pb-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-base">{plan.title}</CardTitle>
                      <CardDescription>
                        {plan.durationS}s · {plan.segments.length} segment{plan.segments.length === 1 ? '' : 's'} ·
                        signal {(plan.score * 100).toFixed(0)}% · momentum {plan.trendScore}/100
                        {plan.quantum
                          ? ` · quantum ${Math.round(plan.quantum.score * 100)}%`
                          : ''}
                      </CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {plan.compound ? (
                        <Badge className="gap-1">
                          <Layers className="h-3 w-3" />
                          Compound
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="gap-1">
                          <Film className="h-3 w-3" />
                          Single
                        </Badge>
                      )}
                      {plan.quantum ? (
                        <Badge
                          variant="outline"
                          className="gap-1"
                          title="QAOA inclusion probability for this clip’s moment(s) — simulated in this browser"
                        >
                          <Atom className="h-3 w-3" />
                          Quantum {Math.round(plan.quantum.score * 100)}%
                        </Badge>
                      ) : null}
                      {plan.published ? (
                        <Badge variant="secondary" className="gap-1">
                          <UploadCloud className="h-3 w-3" />
                          On Twitch
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div className="space-y-1.5">
                    {plan.segments.map((segment, index) => (
                      <div key={`${plan.id}-${segment.momentId}`} className="flex items-center gap-2 text-xs">
                        <span className="w-6 text-muted-foreground">{index + 1}</span>
                        <div className="relative h-3 flex-1 overflow-hidden rounded bg-muted">
                          <div
                            className="absolute inset-y-0 rounded bg-primary/70"
                            style={{
                              left: `${Math.min(100, (segment.startMs / Math.max(1, report.durationMs)) * 100)}%`,
                              width: `${Math.max(
                                1.5,
                                ((segment.endMs - segment.startMs) / Math.max(1, report.durationMs)) * 100,
                              )}%`,
                            }}
                          />
                        </div>
                        <span className="w-28 shrink-0 tabular-nums text-muted-foreground">
                          {formatOffset(segment.startMs)}–{formatOffset(segment.endMs)}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor={`caption-${plan.id}`} className="text-xs">
                      Caption (generated from this moment’s chat — edit freely)
                    </Label>
                    <Textarea
                      id={`caption-${plan.id}`}
                      value={plan.caption}
                      onChange={(event) =>
                        setPlans(
                          plans.map((entry) =>
                            entry.id === plan.id ? { ...entry, caption: event.target.value } : entry,
                          ),
                        )
                      }
                      className="min-h-[92px] text-sm"
                    />
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => copy(plan.caption, 'Caption')}>
                      <ClipboardCopy className="h-3.5 w-3.5" />
                      Copy caption
                    </Button>
                    {plan.quantum ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => copy(quantumCertificateJson(plan), 'Quantum stamp')}
                        title="Copy this clip’s quantum score, solver details and checksum as JSON"
                      >
                        <Atom className="h-3.5 w-3.5" />
                        Copy quantum stamp
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        copy(
                          plan.segments
                            .map((segment) => `${formatOffset(segment.startMs)}–${formatOffset(segment.endMs)}`)
                            .join(', '),
                          'Timestamp',
                        )
                      }
                    >
                      <Scissors className="h-3.5 w-3.5" />
                      Timestamps
                    </Button>
                    {source && timestampUrl(source, plan.segments[0].startMs) ? (
                      <Button size="sm" variant="ghost" asChild>
                        <a
                          href={timestampUrl(source, plan.segments[0].startMs) ?? '#'}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Open at timestamp
                        </a>
                      </Button>
                    ) : null}
                    {source?.kind === 'file' ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onSeekSource(plan.segments[0].startMs)}
                      >
                        <Scissors className="h-3.5 w-3.5" />
                        Seek player
                      </Button>
                    ) : null}
                    {source?.kind === 'youtube' && source.externalId ? (
                      <Button size="sm" variant="ghost" asChild>
                        <a
                          href={studioEditorUrl(source.externalId)}
                          target="_blank"
                          rel="noreferrer noopener"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Studio editor
                        </a>
                      </Button>
                    ) : null}
                    {plan.published ? (
                      <Button size="sm" variant="ghost" asChild>
                        <a href={plan.published.editUrl} target="_blank" rel="noreferrer noopener">
                          <ExternalLink className="h-3.5 w-3.5" />
                          Edit clip on Twitch
                        </a>
                      </Button>
                    ) : source?.kind === 'youtube' ? null : (
                      <Button
                        size="sm"
                        onClick={() => handleCreateClip(plan)}
                        disabled={publishing === plan.id || !credentials?.userId}
                        title={
                          credentials?.userId
                            ? 'Creates a clip of the live broadcast at the moment you press it'
                            : 'Connect Twitch to enable'
                        }
                      >
                        {publishing === plan.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <UploadCloud className="h-3.5 w-3.5" />
                        )}
                        Create clip now
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <RealityNote>
            Twitch’s clip API clips the broadcast at the moment you call it — it cannot reach a timestamp from an
            hour ago. YouTube has no public clip or trim API at all, which is why a YouTube plan links to the exact
            second and to Studio instead. Compound plans are a cut list: the app writes the timestamps and caption,
            your editor does the stitching. Every plan’s quantum stamp records the QAOA inclusion score, qubits,
            energy and checksum from this browser simulation; it is a ranking signal, not a view forecast.
          </RealityNote>
        </>
      ) : (
        <div className="space-y-3">
          <Progress value={0} className="h-1" />
          <RealityNote>
            No plans yet. Optimise above to select moments; compound clips appear when selected moments sit within
            the gap you chose.
          </RealityNote>
        </div>
      )}
    </div>
  );
}
