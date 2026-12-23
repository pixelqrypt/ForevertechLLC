import type {
  ClipPlan,
  ClipQuantumStamp,
  ClipSegment,
  Moment,
  QuantumSelection,
  SignalReport,
  VideoSource,
} from '@/types/twitch-growth';
import { formatOffset, twitchTimeParam } from '@/lib/signals/analyze';
import { timestampUrl } from '@/lib/sources/url';
import { quantumFingerprint } from '@/lib/quantum/dimension';
import { buildCaption, type CaptionContext } from './caption';

export interface PlanOptions extends CaptionContext {
  /** Moments closer than this are woven into one compound clip. */
  compoundGapMs?: number;
  /** Hard cap on segments in a compound clip. */
  maxSegments?: number;
}

function segmentFrom(moment: Moment): ClipSegment {
  return {
    startMs: moment.startMs,
    endMs: moment.endMs,
    momentId: moment.id,
    label: formatOffset(moment.startMs),
  };
}

/**
 * Turn a quantum/classical selection into publishable clip plans.
 *
 * Selected moments that sit next to each other are woven into a single compound
 * clip (multiple timeline segments back to back). Everything else becomes a
 * single-moment clip. No clip is ever produced from an unselected moment.
 */
export function planClips(
  report: SignalReport,
  selection: QuantumSelection,
  options: PlanOptions = {},
): ClipPlan[] {
  const compoundGapMs = options.compoundGapMs ?? 45_000;
  const maxSegments = Math.max(1, options.maxSegments ?? 3);

  const selected = selection.selected
    .map((index) => report.moments[index])
    .filter((moment): moment is Moment => Boolean(moment))
    .sort((a, b) => a.startMs - b.startMs);

  const groups: Moment[][] = [];
  for (const moment of selected) {
    const current = groups[groups.length - 1];
    if (current) {
      const last = current[current.length - 1];
      const gap = moment.startMs - last.endMs;
      if (gap <= compoundGapMs && current.length < maxSegments) {
        current.push(moment);
        continue;
      }
    }
    groups.push([moment]);
  }

  const momentOrder = new Map(report.moments.map((moment, index) => [moment.id, index]));

  return groups.map((group, index) => {
    const first = group[0];
    const segments = group.map(segmentFrom);
    const durationS = Math.round(
      segments.reduce((total, segment) => total + (segment.endMs - segment.startMs), 0) / 1000,
    );

    // Quantum stamp: mean inclusion probability of this clip's moments, plus
    // the solver details and a checksum of the QUBO + bitstring it came from.
    const segmentScores = group.map((moment) =>
      Math.min(1, Math.max(0, moment.quantumScore ?? 0)),
    );
    const quantumScore =
      segmentScores.reduce((total, value) => total + value, 0) / Math.max(1, segmentScores.length);
    const quantum: ClipQuantumStamp = {
      score: Math.min(1, Math.max(0, quantumScore)),
      segmentScores,
      method: selection.method,
      variables: selection.variables,
      qubits: selection.qubits,
      layers: selection.layers,
      gamma: selection.gamma,
      beta: selection.beta,
      energy: selection.energy,
      exactEnergy: selection.exactEnergy,
      bitstring: selection.bitstring,
      fingerprint: quantumFingerprint(
        [
          report.moments.map((moment) => moment.id).join('|'),
          selection.selected.map((value) => momentsKey(report, value, momentOrder)).join('|'),
          selection.energy.toFixed(6),
          selection.bitstring ?? '',
          selection.method,
        ].join('#'),
      ),
      stampedAt: Date.now(),
    };
    const merged: Moment = {
      ...first,
      id: group.map((moment) => moment.id).join('+'),
      endMs: group[group.length - 1].endMs,
      messages: group.reduce((total, moment) => total + moment.messages, 0),
      uniqueChatters: group.reduce((total, moment) => total + moment.uniqueChatters, 0),
      emoteCount: group.reduce((total, moment) => total + moment.emoteCount, 0),
      trendScore: Math.round(
        group.reduce((total, moment) => total + moment.trendScore, 0) / group.length,
      ),
      topEmotes: group.flatMap((moment) => moment.topEmotes).slice(0, 4),
      topMessages: group.flatMap((moment) => moment.topMessages).slice(0, 3),
      score: Math.max(...group.map((moment) => moment.score)),
    };

    const { caption, title, hashtags } = buildCaption(merged, options);

    return {
      id: `clip-${index + 1}-${Math.round(first.startMs / 1000)}`,
      title: group.length > 1 ? `${title} (compound)`.slice(0, 100) : title,
      caption,
      hashtags,
      durationS,
      segments,
      compound: group.length > 1,
      score: merged.score,
      trendScore: merged.trendScore,
      momentIds: group.map((moment) => moment.id),
      published: null,
      quantum,
    } satisfies ClipPlan;
  });
}

function momentsKey(
  report: SignalReport,
  index: number,
  order: Map<string, number>,
): string {
  const moment = report.moments[index];
  if (!moment) return String(index);
  return `${order.get(moment.id) ?? index}:${moment.id}`;
}

/** Deep link to the exact second of a VOD, for trimming the real clip. */
export function vodUrl(videoId: string, offsetMs: number): string {
  return `https://www.twitch.tv/videos/${videoId}?t=${twitchTimeParam(offsetMs)}`;
}

export function plansToMarkdown(
  plans: ClipPlan[],
  context: { channel?: string; sessionTitle?: string; vodId?: string; source?: VideoSource | null } = {},
): string {
  const lines = [
    `# Clip plan — ${context.sessionTitle || 'stream'}`,
    '',
    context.channel ? `Channel: twitch.tv/${context.channel}` : '',
    `Generated ${new Date().toLocaleString()}`,
    '',
  ].filter(Boolean);

  for (const plan of plans) {
    lines.push(`## ${plan.title}`);
    lines.push('');
    lines.push(`- Length: ${plan.durationS}s across ${plan.segments.length} segment(s)`);
    lines.push(`- Signal: ${(plan.score * 100).toFixed(0)}% · momentum ${plan.trendScore}/100`);
    if (plan.quantum) {
      const solver =
        plan.quantum.method === 'qaoa'
          ? `QAOA · ${plan.quantum.qubits} qubits · p=${plan.quantum.layers}`
          : plan.quantum.method === 'exact'
            ? 'exact search'
            : 'classical fallback';
      lines.push(
        `- Quantum stamp: ${Math.round(plan.quantum.score * 100)}% inclusion · ${solver} · energy ${plan.quantum.energy.toFixed(2)} · fp ${plan.quantum.fingerprint}`,
      );
    }
    lines.push(
      `- Segments: ${plan.segments
        .map((segment) => `${formatOffset(segment.startMs)}–${formatOffset(segment.endMs)}`)
        .join(', ')}`,
    );
    const links = plan.segments
      .map((segment) =>
        context.source
          ? timestampUrl(context.source, segment.startMs)
          : context.vodId
            ? vodUrl(context.vodId, segment.startMs)
            : null,
      )
      .filter((value): value is string => Boolean(value));

    if (links.length > 0) {
      lines.push(`- ${context.source ? 'Source' : 'VOD'}: ${links.join('\n         ')}`);
    }
    if (context.source) {
      lines.push(`- Clip source: ${context.source.title} (${context.source.kind})`);
    }
    lines.push('');
    lines.push('```');
    lines.push(plan.caption);
    lines.push('```');
    lines.push('');
  }

  lines.push('Created with PixelClip. Captions are generated from the chat data shown above.');
  return lines.join('\n');
}

export function plansToJson(plans: ClipPlan[]): string {
  return JSON.stringify(plans, null, 2);
}
