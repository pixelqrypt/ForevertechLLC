/**
 * The merged AutoClip + Publish tab.
 *
 * One destinations card, one place clips are cut, one list of finished live
 * clips — so a creator does not set the same accounts up in two tabs or hunt
 * for where a clip went. AutoClipStudio reads the same saved destinations, and
 * this tab sends the clips the Live panel finished.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Scissors } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { AutoClipStudio } from '@/components/twitch/autoclip/AutoClipStudio';
import { LiveClipsPanel } from '@/components/twitch/clips/LiveClipsPanel';
import { PublishTargets } from '@/components/twitch/publish/PublishTargets';
import { SectionHeading } from '@/components/twitch/shared/shared';
import { storedClipBlob, type StoredLiveClip } from '@/lib/live/clip-store';
import { readClip } from '@/lib/autoclip/session';
import {
  AUTO_PUBLISH_KEY,
  normalizeAutoPublish,
  pacedSend,
  PUBLISHED_EVENT,
  readAutoPublish,
  readPublishResults,
  readYouTubeToken,
  sendLiveClip,
  writeAutoPublish,
  type AutoPublishConfig,
} from '@/lib/publish/auto';
import {
  finishSend,
  markDestinations,
  patchSend,
  sendDestinations,
  startSend,
} from '@/lib/publish/activity';
import {
  markSending,
  POOL_EVENT,
  poolStatus,
  releaseList,
  removeFromPool,
  unmarkSending,
  type PoolEntry,
} from '@/lib/publish/pool';
import { paceSummary, PACE_EVENT } from '@/lib/publish/spacing';
import type { PublishResult } from '@/lib/publish/types';
import { useLocalStorage } from '@/lib/storage';
import type { VideoSource, YouTubeCredentials } from '@/types/twitch-growth';
import { toast } from 'sonner';

interface StudioProps {
  sources: VideoSource[];
  activeSourceId: string | null;
  youtubeCredentials: YouTubeCredentials | null;
  onSaveYouTubeCredentials: (credentials: YouTubeCredentials | null) => void;
  channel: string;
}

export function Studio({
  sources,
  activeSourceId,
  youtubeCredentials,
  onSaveYouTubeCredentials,
  channel,
}: StudioProps) {
  const [storedConfig, setStoredConfig] = useLocalStorage<AutoPublishConfig>(
    AUTO_PUBLISH_KEY,
    readAutoPublish(),
  );
  // Older saved settings may miss fields such as relayToken or privacy.
  const config = normalizeAutoPublish(storedConfig);
  const setConfig = useCallback(
    (next: AutoPublishConfig) => {
      const clean = normalizeAutoPublish(next);
      writeAutoPublish(clean);
      setStoredConfig(clean);
    },
    [setStoredConfig],
  );
  const [results, setResults] = useState<Record<string, PublishResult[]>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [pool, setPool] = useState(() => poolStatus());
  const [releasing, setReleasing] = useState(false);
  const releasingRef = useRef(false);

  const refresh = useCallback(() => setResults(readPublishResults()), []);

  // Repair the saved row once on open, so every tab reads the same fields.
  useEffect(() => {
    writeAutoPublish(normalizeAutoPublish(storedConfig));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    refresh();
    const onPublished = () => refresh();
    const onFocus = () => refresh();
    window.addEventListener(PUBLISHED_EVENT, onPublished);
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener(PUBLISHED_EVENT, onPublished);
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh]);

  useEffect(() => {
    const onPool = () => setPool(poolStatus());
    window.addEventListener(POOL_EVENT, onPool);
    // A reset of today's count lets waiting pool clips go again.
    window.addEventListener(PACE_EVENT, onPool);
    window.addEventListener('storage', onPool);
    return () => {
      window.removeEventListener(POOL_EVENT, onPool);
      window.removeEventListener(PACE_EVENT, onPool);
      window.removeEventListener('storage', onPool);
    };
  }, []);

  useEffect(() => {
    if (!config.enabled || !pool.enough || releasingRef.current) return;
    void releasePool();
    // The pool events are the trigger: a new ready clip or a new threshold.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pool, config.enabled]);

  /** The clip a pool entry points at, in the shape the send needs. */
  function clipForEntry(entry: PoolEntry): StoredLiveClip | null {
    if (entry.kind === 'live') return entry.clip ?? null;
    const job = entry.job;
    if (!job) return null;
    return {
      id: job.id,
      title: job.title,
      caption: job.caption,
      createdAt: Date.now(),
      seconds: Math.max(1, Math.round((job.endMs - job.startMs) / 1000)),
      ext: 'mp4',
      note: 'Cut in AutoClip & Publish.',
      size: 0,
    };
  }

  /**
   * Releases the best ready clips, best score first, one time slot each.
   * Nothing here runs while the pool holds too few ready clips.
   */
  async function releasePool(manual = false) {
    if (releasingRef.current) return;
    const status = poolStatus();
    if (!status.enough) {
      if (manual) {
        toast.error(
          `The pool has ${status.ready} of ${status.threshold} ready clips. Nothing posts yet.`,
        );
      }
      return;
    }
    if (config.platforms.length === 0) {
      if (manual) toast.error('Pick at least one destination above first.');
      return;
    }
    const pace = paceSummary(config, Date.now());
    const room = Math.max(0, pace.limit - pace.used);
    if (room === 0) {
      if (manual) {
        toast.error(
          `Auto-send has used today's ${pace.limit} clips. Press “Reset today” in Auto-send progress to send again now.`,
        );
      }
      return;
    }
    // A press may send every clip the day still allows; the automatic release
    // takes one, so the next one waits for its own gap.
    const list = releaseList(manual ? room : Math.min(1, room)).filter(
      (entry) =>
        !entry.onlyPlatforms ||
        entry.onlyPlatforms.some((platform) => config.platforms.includes(platform)),
    );
    if (list.length === 0) return;
    releasingRef.current = true;
    setReleasing(true);
    try {
      for (const entry of list) {
        const blob =
          entry.kind === 'live' ? await storedClipBlob(entry.id) : await readClip(entry.id);
        if (!blob) {
          removeFromPool(entry.id);
          toast.error(
            `The file for “${entry.title}” is not on this device, so it left the pool.`,
          );
          continue;
        }
        const clip = clipForEntry(entry);
        if (!clip) {
          removeFromPool(entry.id);
          continue;
        }
        // An Instagram-only copy posts only to Instagram, even when the user
        // picked other destinations for ordinary clips.
        const only = entry.onlyPlatforms?.filter((platform) => config.platforms.includes(platform));
        const sendConfig =
          only && only.length > 0 && only.length < config.platforms.length
            ? { ...config, platforms: only }
            : config;
        const activityId = startSend({
          id: entry.id,
          title: entry.title,
          fileName: `clip-${entry.id}.${clip.ext}`,
          size: blob.size,
          seconds: entry.seconds,
          destinations: sendDestinations(sendConfig.platforms, entry.refused),
        });
        markSending([entry.id]);
        try {
          const outcome = await pacedSend(sendConfig, async () => {
            patchSend(activityId, { stage: 'sending', progress: 0 });
            markDestinations(activityId, sendConfig.platforms, 'sending');
            const sent = await sendLiveClip(clip, blob, sendConfig, {
              channel,
              accessToken: readYouTubeToken(),
            });
            finishSend(activityId, sent);
            return sent;
          });
          if (outcome.kind === 'blocked') {
            patchSend(activityId, { stage: 'failed', message: outcome.message });
            toast.error(outcome.message);
            break;
          }
          if (outcome.kind === 'scheduled') {
            patchSend(activityId, { stage: 'waiting', at: outcome.at, message: outcome.message });
            toast.success(outcome.message);
            removeFromPool(entry.id);
          }
          if (outcome.kind === 'sent') {
            removeFromPool(entry.id);
            const failed = outcome.results.filter((result) => !result.ok);
            if (failed.length > 0) toast.error(failed[0].message);
            else toast.success(`Sent “${entry.title}”.`);
          }
          refresh();
        } finally {
          unmarkSending([entry.id]);
        }
      }
    } finally {
      releasingRef.current = false;
      setReleasing(false);
      setPool(poolStatus());
    }
  }

  async function sendLive(clip: StoredLiveClip) {
    if (config.platforms.length === 0) {
      toast.error('Pick at least one destination above first.');
      return;
    }
    setSendingId(clip.id);
    setProgress(0);
    const blob = await storedClipBlob(clip.id);
    if (!blob) {
      setSendingId(null);
      toast.error('The file is no longer on this device, so there is nothing to upload.');
      return;
    }
    try {
      const sent = await sendLiveClip(clip, blob, config, {
        channel,
        // That reader also rejects a token an hour old, so an expired sign-in
        // reports itself instead of being sent to Google.
        accessToken: readYouTubeToken(),
        onProgress: setProgress,
      });
      setResults(readPublishResults());
      const failed = sent.filter((result) => !result.ok);
      if (failed.length > 0) toast.error(failed[0].message);
      else toast.success(`Sent to ${sent.map((result) => result.platform).join(', ')}.`);
    } finally {
      setSendingId(null);
      setProgress(0);
    }
  }

  return (
    <div className="space-y-6">
      <SectionHeading
        title="AutoClip & Publish"
        description="Cut a recording into clips, hear the captions and automatic titles on this device, type your own title and caption lines where you want them, then send clips to YouTube, Facebook and Instagram — one press, or automatically as each clip finishes."
        actions={
          <Badge variant="outline" className="gap-1.5">
            <Scissors className="h-3 w-3" />
            FFmpeg in the browser
          </Badge>
        }
      />

      <PublishTargets
        config={config}
        onChange={setConfig}
        youtubeCredentials={youtubeCredentials}
        onSaveYouTubeCredentials={onSaveYouTubeCredentials}
        onSendBest={() => void releasePool(true)}
        poolSending={releasing}
      />

      <AutoClipStudio
        sources={sources}
        activeSourceId={activeSourceId}
        youtubeCredentials={youtubeCredentials}
        targets={config}
        onChangeTargets={setConfig}
      />

      <LiveClipsPanel
        title="Finished live clips"
        description="Every clip the Live panel cut, newest first. Add your own title or caption on the card, then send one that is already done with the destinations above."
        emptyHint="Start a capture in the Live tab. Each clip appears here the moment its cut finishes."
        channel={channel}
        onSend={(clip) => void sendLive(clip)}
        sendingId={sendingId}
        sendProgress={progress}
        results={results}
      />
    </div>
  );
}
