import { Plug } from 'lucide-react';
import type { TwitchCredentials, YouTubeCredentials } from '@/types/twitch-growth';
import { ConnectionCard } from './ConnectionCard';
import { YouTubeConnection } from './YouTubeConnection';

/**
 * The one place connections are made. Both cards sit side by side above the
 * tabs, so a visitor never has to hunt through a tab to find the button.
 */
export function ConnectBar({
  twitch,
  onSaveTwitch,
  youtube,
  onSaveYouTube,
}: {
  twitch: TwitchCredentials | null;
  onSaveTwitch: (credentials: TwitchCredentials | null) => void;
  youtube: YouTubeCredentials | null;
  onSaveYouTube: (credentials: YouTubeCredentials | null) => void;
}) {
  return (
    <section
      aria-labelledby="connect-heading"
      className="space-y-3 rounded-xl border bg-muted/30 p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="connect-heading" className="flex items-center gap-2 text-sm font-semibold">
          <Plug className="h-4 w-4" />
          Connect your channels
        </h2>
        <p className="text-xs text-muted-foreground">
          One button each. Everything stays in this browser.
        </p>
      </div>
      <div className="grid gap-3 xl:grid-cols-2">
        <ConnectionCard credentials={twitch} onSave={onSaveTwitch} />
        <YouTubeConnection credentials={youtube} onSave={onSaveYouTube} />
      </div>
    </section>
  );
}
