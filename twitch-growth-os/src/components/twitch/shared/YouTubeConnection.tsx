import { useState } from 'react';
import { CheckCircle2, ExternalLink, Loader2, Trash2, Youtube } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { fetchMyChannel, verifyApiKey, YouTubeError } from '@/lib/youtube/api';
import type { YouTubeCredentials } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { RealityNote } from './shared';

export function YouTubeConnection({
  credentials,
  onSave,
}: {
  credentials: YouTubeCredentials | null;
  onSave: (credentials: YouTubeCredentials | null) => void;
}) {
  const [apiKey, setApiKey] = useState(credentials?.apiKey ?? '');
  const [accessToken, setAccessToken] = useState(credentials?.accessToken ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleVerify() {
    if (!apiKey.trim() && !accessToken.trim()) {
      setError('Add an API key, an OAuth token, or both.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const draft: YouTubeCredentials = {
        apiKey: apiKey.trim(),
        accessToken: accessToken.trim(),
      };

      if (draft.apiKey) await verifyApiKey(draft.apiKey);
      const channel = draft.accessToken ? await fetchMyChannel(draft) : null;

      onSave({
        ...draft,
        channelTitle: channel?.title,
        channelId: channel?.id,
        validatedAt: Date.now(),
      });
      toast.success(
        channel ? `Connected to ${channel.title}` : 'API key works — metadata only, no live chat.',
      );
    } catch (caught) {
      setError(
        caught instanceof YouTubeError
          ? caught.message
          : caught instanceof Error
            ? caught.message
            : 'Could not validate YouTube credentials.',
      );
    } finally {
      setBusy(false);
    }
  }

  if (credentials) {
    return (
      <Card className="border-red-500/30 bg-red-50/40">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {credentials.channelTitle || 'YouTube'}
            <Badge variant="outline" className="ml-1">
              <Youtube className="mr-1 h-3 w-3" />
              {credentials.accessToken ? 'OAuth' : 'API key'}
            </Badge>
          </CardTitle>
          <CardDescription>
            {credentials.accessToken
              ? 'Metadata and live chat with youtube.readonly.'
              : 'Metadata only — live chat needs an OAuth token.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {!credentials.accessToken ? (
            <p className="text-xs text-amber-700">
              Without an OAuth token this app can read video metadata but not live chat. Twitch chat capture and
              log import still work without YouTube credentials.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => onSave(null)}>
              <Trash2 className="h-4 w-4" />
              Disconnect
            </Button>
            <Button variant="ghost" size="sm" asChild>
              <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer noopener">
                <ExternalLink className="h-4 w-4" />
                Google Cloud console
              </a>
            </Button>
          </div>
          <RealityNote>
            Credentials stay in this browser and are forwarded per request through <code>/api/youtube</code>. Live
            chat is only available for broadcasts your token can manage.
          </RealityNote>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Youtube className="h-4 w-4" />
          Connect YouTube
        </CardTitle>
        <CardDescription>
          API key for metadata, OAuth token for live chat and your own broadcasts.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="yt-key">API key</Label>
          <Input
            id="yt-key"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder="AIza…"
            autoComplete="off"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="yt-token">OAuth access token</Label>
          <Input
            id="yt-token"
            type="password"
            value={accessToken}
            onChange={(event) => setAccessToken(event.target.value)}
            placeholder="ya29…"
            autoComplete="off"
          />
        </div>

        {error ? (
          <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={handleVerify} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            Save and verify
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <a href="https://developers.google.com/youtube/v3/guides/auth/server-side-web-apps" target="_blank" rel="noreferrer noopener">
              <ExternalLink className="h-4 w-4" />
              OAuth docs
            </a>
          </Button>
        </div>

        <RealityNote>
          Create a key in Google Cloud → enable “YouTube Data API v3”. For live chat, an OAuth token with{' '}
          <code>youtube.readonly</code> is required; API keys alone cannot read chat. Quota is shared with your
          Cloud project.
        </RealityNote>
      </CardContent>
    </Card>
  );
}
