import { useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Trash2,
  Youtube,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { fetchMyChannel, verifyApiKey } from '@/lib/youtube/api';
import { connectGoogle, googleSignInReady } from '@/lib/connections/google-oauth';
import { describeExpiry } from '@/lib/connections/expiry';
import type { YouTubeCredentials } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { RealityNote } from './shared';

function errorText(caught: unknown, fallback: string): string {
  if (caught instanceof Error && caught.message) return caught.message;
  return fallback;
}

export function YouTubeConnection({
  credentials,
  onSave,
}: {
  credentials: YouTubeCredentials | null;
  onSave: (credentials: YouTubeCredentials | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [apiKey, setApiKey] = useState(credentials?.apiKey ?? '');
  const [accessToken, setAccessToken] = useState('');

  async function handleConnect() {
    setBusy(true);
    setError('');
    try {
      const token = await connectGoogle();
      const draft: YouTubeCredentials = {
        apiKey: '',
        accessToken: token.accessToken,
        authKind: 'oauth',
        expiresAt: token.expiresAt,
      };
      const channel = await fetchMyChannel(draft);
      onSave({
        ...draft,
        channelTitle: channel?.title,
        channelId: channel?.id,
        validatedAt: Date.now(),
      });
      toast.success(channel ? `Connected to ${channel.title}` : 'YouTube connected.');
    } catch (caught) {
      setError(errorText(caught, 'Could not finish the Google sign-in.'));
    } finally {
      setBusy(false);
    }
  }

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
        authKind: 'manual',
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
      setError(errorText(caught, 'Could not validate YouTube credentials.'));
    } finally {
      setBusy(false);
    }
  }

  if (credentials) {
    const expiry = describeExpiry(credentials.expiresAt);
    const viaSignIn = Boolean(credentials.accessToken) && credentials.authKind === 'oauth';

    return (
      <Card
        className={
          expiry?.expired
            ? 'border-amber-500/40 bg-amber-50/40'
            : 'border-red-500/30 bg-red-50/40'
        }
      >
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
              ? 'Metadata, live chat and clip upload with your own YouTube sign-in.'
              : 'Metadata only — live chat needs a YouTube sign-in.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {expiry ? (
            <p className={`text-xs ${expiry.expired ? 'font-medium text-amber-800' : 'text-muted-foreground'}`}>
              Token {expiry.text}.
            </p>
          ) : null}

          {!credentials.accessToken ? (
            <p className="text-xs text-amber-700">
              Without a YouTube sign-in this app can read video metadata but not live chat. Twitch chat
              capture and log import still work.
            </p>
          ) : null}

          <div className="flex flex-wrap gap-2">
            {googleSignInReady ? (
              <Button variant="outline" size="sm" onClick={handleConnect} disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                {viaSignIn ? 'Reconnect' : 'Connect with Google'}
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => onSave(null)} disabled={busy}>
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

          {error ? (
            <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          ) : null}

          <RealityNote>
            Credentials stay in this browser and are forwarded per request through{' '}
            <code>/api/youtube</code>. Live chat is only available for broadcasts your token can manage.
            Google tokens last about an hour; reconnect then.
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
          Sign in with your own Google account to read your channel, its live chat, and upload clips you
          choose. Every visitor connects their own.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {googleSignInReady ? (
          <div className="space-y-2">
            <Button onClick={handleConnect} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Youtube className="h-4 w-4" />}
              Connect with Google
            </Button>
            <p className="text-xs text-muted-foreground">
              Opens Google’s own window. It asks for <code>youtube.readonly</code> and{' '}
              <code>youtube.upload</code> — nothing else.
            </p>
            <p className="text-[11px] text-muted-foreground">
              Google shows a “not verified” warning to accounts outside the app’s test users until its
              consent screen is verified. That is Google’s check, not this app’s.
            </p>
          </div>
        ) : (
          <div className="rounded-md border border-amber-500/40 bg-amber-50/60 px-3 py-2 text-xs text-amber-800">
            <p className="font-medium">Google sign-in is not switched on for this site yet.</p>
            <p className="mt-1">
              The site owner adds the Google OAuth Client ID as <code>VITE_GOOGLE_CLIENT_ID</code> in the
              hosting settings, then redeploys. A Client ID is not a secret.
            </p>
          </div>
        )}

        {error ? (
          <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        ) : null}

        <details className="rounded-md border px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium">Advanced: paste a key or token</summary>
          <div className="mt-3 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="yt-key">API key (metadata only)</Label>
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
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleVerify} disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Save and verify
              </Button>
              <Button variant="ghost" size="sm" asChild>
                <a
                  href="https://developers.google.com/youtube/v3/guides/auth/server-side-web-apps"
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  <ExternalLink className="h-4 w-4" />
                  OAuth docs
                </a>
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              API keys can read public video metadata but never live chat. Quota is shared with the Cloud
              project that owns the key.
            </p>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}
