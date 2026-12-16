/**
 * Shared local subtitle controls: model size, sound cleanup, word fixes and
 * accuracy scores. The same panel is shown in Live and AutoClip, and every
 * transcription path reads the saved settings.
 */
import { useEffect, useId, useState } from 'react';
import { AudioLines, Gauge } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  SUBTITLE_MODELS,
  formatWordFixes,
  parseWordFixes,
  readSubtitleSettings,
  writeSubtitleSettings,
  type SubtitleSettings,
  type WhisperModelChoice,
} from '@/lib/autoclip/subtitle-settings';
import {
  SUBTITLE_STATS_EVENT,
  readLastTranscript,
  readSubtitleStats,
  recordAccuracyScore,
  scoreTranscript,
  subtitleAccuracySummary,
} from '@/lib/autoclip/subtitle-stats';

const MODEL_ORDER: WhisperModelChoice[] = ['tiny', 'base', 'small'];

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function modelName(id: string): string {
  return SUBTITLE_MODELS[id as WhisperModelChoice]?.label ?? id;
}

export function SubtitleUpgradePanel() {
  const [settings, setSettings] = useState<SubtitleSettings>(() => readSubtitleSettings());
  const [fixText, setFixText] = useState(() => formatWordFixes(settings.fixes));
  const [stats, setStats] = useState(() => readSubtitleStats());
  const [last, setLast] = useState(() => readLastTranscript());
  const [reference, setReference] = useState('');
  const [scoreNote, setScoreNote] = useState('');
  const uid = useId();
  const fixesId = `${uid}-word-fixes`;
  const correctId = `${uid}-correct-words`;

  useEffect(() => {
    const refresh = () => {
      setStats(readSubtitleStats());
      setLast(readLastTranscript());
    };
    window.addEventListener(SUBTITLE_STATS_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(SUBTITLE_STATS_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  function update(next: SubtitleSettings) {
    setSettings(next);
    writeSubtitleSettings(next);
  }

  function scoreLast() {
    const recent = readLastTranscript();
    if (!recent) {
      setScoreNote('Run a clip or press “Listen now” first. Then type the correct words here.');
      return;
    }
    const score = scoreTranscript(recent.text, reference);
    if (!score) {
      setScoreNote('Type the correct words from the last clip first.');
      return;
    }
    recordAccuracyScore({
      model: recent.model,
      accuracy: score.accuracy,
      errors: score.errors,
      referenceWords: score.referenceWords,
    });
    setStats(readSubtitleStats());
    setScoreNote(
      `Word accuracy: ${formatNumber(score.accuracy)}% · ${score.errors} word error${
        score.errors === 1 ? '' : 's'
      } (${score.substitutions} wrong, ${score.deletions} missing, ${score.insertions} extra).`,
    );
  }

  const summary = subtitleAccuracySummary(stats);
  const recentScores = stats.scores.slice(-3).reverse();

  return (
    <div className="space-y-3 rounded-lg border p-2.5">
      <div className="space-y-1">
        <Label className="text-xs">Free local subtitles · model, sound and word fixes</Label>
        <p className="text-[11px] text-muted-foreground">
          Download the model once. Then listening runs on this device with no account and no key.
        </p>
      </div>

      <div className="space-y-1.5">
        <span className="block text-[11px] text-muted-foreground">Speech model</span>
        <div className="flex flex-wrap gap-1.5">
          {MODEL_ORDER.map((id) => {
            const info = SUBTITLE_MODELS[id];
            return (
              <Button
                key={id}
                size="sm"
                variant={settings.model === id ? 'default' : 'outline'}
                aria-pressed={settings.model === id}
                className="h-auto flex-col items-start px-2.5 py-1 text-left"
                onClick={() => update({ ...settings, model: id })}
              >
                <span className="text-xs font-medium">{info.label}</span>
                <span className="text-[10px] opacity-80">
                  {info.note} · {info.size}
                </span>
              </Button>
            );
          })}
        </div>
        <p className="text-[11px] text-muted-foreground">
          Base is a good default. Small takes longer but hears noisy speech better.
        </p>
      </div>

      <label className="flex items-start gap-2 text-xs text-muted-foreground">
        <Checkbox
          checked={settings.clean}
          onCheckedChange={(checked) => update({ ...settings, clean: checked === true })}
        />
        <span>Clean the clip sound before listening: remove rumble and even out quiet speech.</span>
      </label>

      <div className="space-y-1">
        <Label htmlFor={fixesId} className="text-xs">
          Word fix list
        </Label>
        <Textarea
          id={fixesId}
          value={fixText}
          onChange={(event) => {
            const nextText = event.target.value;
            setFixText(nextText);
            update({ ...settings, fixes: parseWordFixes(nextText) });
          }}
          rows={3}
          placeholder={'koby = Kobe\nrun it back = run it back'}
          className="font-mono text-xs"
        />
        <p className="text-[11px] text-muted-foreground">
          One fix per line: wrong word = right word. Capitals copy as written. Applies to new
          subtitle runs.
        </p>
      </div>

      <div className="space-y-2 border-t pt-2.5">
        <p className="flex items-center gap-1.5 text-xs font-medium">
          <Gauge className="h-3.5 w-3.5" /> Subtitle accuracy
        </p>
        {summary.total > 0 ? (
          <p className="text-[11px] text-muted-foreground">
            Clips with subtitles: {summary.withWords} of {summary.total} (
            {summary.coveragePercent}%). No-subtitle rate: {summary.noSubtitlePercent}%. Average
            listening time: {formatNumber(summary.averageSeconds)} s.
          </p>
        ) : (
          <p className="text-[11px] text-muted-foreground">
            No subtitle runs yet. A score appears after the app listens to a clip.
          </p>
        )}

        <div className="space-y-1">
          <Label htmlFor={correctId} className="text-xs">
            Correct words from the last clip
          </Label>
          <Textarea
            id={correctId}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            rows={2}
            placeholder="Type what was really said in the last clip…"
            className="text-xs"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={scoreLast}>
              <AudioLines className="h-3.5 w-3.5" /> Score last result
            </Button>
            {last ? (
              <span className="text-[11px] text-muted-foreground">
                Last result: {last.cueCount} line{last.cueCount === 1 ? '' : 's'} from{' '}
                {modelName(last.model)}.
              </span>
            ) : null}
          </div>
        </div>
        {scoreNote ? <p className="text-[11px] text-muted-foreground">{scoreNote}</p> : null}
        {recentScores.length > 0 ? (
          <p className="text-[11px] text-muted-foreground">
            Recent scores:{' '}
            {recentScores
              .map((score) => `${modelName(score.model)} ${formatNumber(score.accuracy)}%`)
              .join(' · ')}
          </p>
        ) : null}
      </div>
    </div>
  );
}
