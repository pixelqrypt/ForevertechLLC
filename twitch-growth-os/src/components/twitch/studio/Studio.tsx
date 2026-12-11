/**
 * The merged AutoClip + Publish tab.
 *
 * One destinations card, one place clips are cut, one list of finished live
 * clips — so a creator does not set the same accounts up in two tabs or hunt
 * for where a clip went. AutoClipStudio reads the same saved destinations, and
 * this tab sends the clips the Live panel finished.
 */
import { useCallback, useEffect, useState } from 'react';
import { Scissors } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { AutoClipStudio } from '@/components/twitch/autoclip/AutoClipStudio';
import { LiveClipsPanel } from '@/components/twitch/clips/LiveClipsPanel';
import { AutoSendBoard } from '@/components/twitch/publish/AutoSendBoard';
import { PublishTargets } from '@/components/twitch/publish/PublishTargets';
import { SectionHeading } from '@/components/twitch/shared/shared';
import { storedClipBlob, type StoredLiveClip } from '@/lib/live/clip-store';
import {
  AUTO_PUBLISH_KEY,
  PUBLISHED_EVENT,
  readAutoPublish,
  readPublishResults,
  readYouTubeToken,
  sendLiveClip,
  type AutoPublishConfig,
} from '@/lib/publish/auto';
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
  const [config, setConfig] = useLocalStorage<AutoPublishConfig>(AUTO_PUBLISH_KEY, readAutoPublish());
  const [results, setResults] = useState<Record<string, PublishResult[]>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);

  const refresh = useCallback(() => setResults(readPublishResults()), []);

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
        description="Cut a recording into clips, add a funny line and a sound, then send them to every account you connected — one press, or automatically as each clip finishes."
        actions={
          <Badge variant="outline" className="gap-1.5">
            <Scissors className="h-3 w-3" />
            FFmpeg in the browser
          </Badge>
        }
      />

      <AutoSendBoard />

      <PublishTargets
        config={config}
        onChange={setConfig}
        youtubeCredentials={youtubeCredentials}
        onSaveYouTubeCredentials={onSaveYouTubeCredentials}
      />

      <AutoClipStudio
        sources={sources}
        activeSourceId={activeSourceId}
        youtubeCredentials={youtubeCredentials}
        targets={config}
      />

      <LiveClipsPanel
        title="Finished live clips"
        description="Every clip the Live panel cut, newest first. Send one that is already done, with the destinations above."
        emptyHint="Start a capture in the Live tab. Each clip appears here the moment its cut finishes."
        onSend={(clip) => void sendLive(clip)}
        sendingId={sendingId}
        sendProgress={progress}
        results={results}
      />
    </div>
  );
}
