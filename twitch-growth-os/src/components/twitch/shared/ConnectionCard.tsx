import { useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  Radio,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Twitch,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { getUser, validateToken } from '@/lib/twitch/helix';
import { connectTwitch, twitchClientId, twitchSignInReady } from '@/lib/connections/twitch-oauth';
import { describeExpiry } from '@/lib/connections/expiry';
import type { TwitchCredentials } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { RealityNote } from './shared';

function errorText(caught: unknown, fallback: string): string {
  if (caught instanceof Error && caught.message) return caught.message;
  return fallback;
}

export function ConnectionCard({
  credentials,
  onSave,
}: {
  credentials: TwitchCredentials | null;
  onSave: (credentials: TwitchCredentials | null) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [clientId, setClientId] = useState(credentials?.clientId ?? twitchClientId);
  const [accessToken, setAccessToken] = useState('');
  const [login, setLogin] = useState(credentials?.login ?? '');
  const [channelName, setChannelName] = useState(credentials?.login ?? '');

  async function handleConnect() {
    setBusy(true);
    setError('');
    try {
      const next = await connectTwitch();
      onSave(next);
      toast.success(`Connected as ${next.displayName ?? next.login}`);
    } catch (caught) {
      setError(errorText(caught, 'Could not finish the Twitch sign-in.'));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Twitch chat is public, so a channel login is a complete connection for
   * capture. No token, no Client ID and no sign-in window are involved; VODs and
   * clip creation still need the sign-in below.
   */
  function handleConnectChannel() {
    const clean = channelName.trim().replace(/^#/, '').toLowerCase();
    if (!clean) {
      setError('Type your Twitch channel name first.');
      return;
    }
    setError('');
    onSave({
      clientId: twitchClientId,
      accessToken: '',
      login: clean,
      displayName: clean,
      authKind: 'channel',
    });
    toast.success(`Connected to #${clean}. Chat capture is ready.`);
  }

  async function handleVerify() {
    const cleanLogin = login.trim().replace(/^#/, '').toLowerCase();
    if (!clientId.trim() || !accessToken.trim() || !cleanLogin) {
      setError('Client ID, token and channel login are all required.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const draft: TwitchCredentials = {
        clientId: clientId.trim(),
        accessToken: accessToken.trim(),
        login: cleanLogin,
        authKind: 'manual',
      };
      const validation = await validateToken(draft);
      if (validation.clientId !== draft.clientId) {
        throw new Error('This token was issued for a different Client ID.');
      }

      const user = await getUser(cleanLogin, draft);
      onSave({
        ...draft,
        login: user?.login ?? cleanLogin,
        userId: user?.id,
        displayName: user?.displayName ?? validation.login,
        scopes: validation.scopes,
        validatedAt: Date.now(),
        expiresAt: Date.now() + validation.expiresInSeconds * 1000,
      });
      toast.success(`Connected as ${user?.displayName ?? validation.login}`);
      setAccessToken('');
    } catch (caught) {
      setError(errorText(caught, 'Could not validate the token.'));
    } finally {
      setBusy(false);
    }
  }

  if (credentials) {
    const scopes = credentials.scopes ?? [];
    const expiry = describeExpiry(credentials.expiresAt);
    const viaSignIn = credentials.authKind === 'oauth';
    const viaChannel = credentials.authKind === 'channel';

    return (
      <Card
        className={
          expiry?.expired
            ? 'border-amber-500/40 bg-amber-50/40'
            : 'border-emerald-600/30 bg-emerald-50/40'
        }
      >
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {credentials.displayName || credentials.login}
            <Badge variant="outline" className="ml-1">
              {credentials.login}
            </Badge>
          </CardTitle>
          <CardDescription>
            {viaChannel
              ? 'Chat only — no login used.'
              : viaSignIn
                ? 'Connected with Twitch sign-in.'
                : 'Connected with a pasted token.'}{' '}
            {!viaChannel && scopes.length > 0
              ? `${scopes.length} scope${scopes.length === 1 ? '' : 's'}.`
              : ''}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {expiry ? (
            <p className={`text-xs ${expiry.expired ? 'font-medium text-amber-800' : 'text-muted-foreground'}`}>
              Token {expiry.text}.
            </p>
          ) : null}

          {viaChannel ? (
            <p className="text-xs text-muted-foreground">
              Live chat works without a login. VOD listing and “Create clip on Twitch” need the sign-in.
            </p>
          ) : scopes.includes('clips:edit') ? (
            <p className="text-xs text-emerald-700">
              <strong>clips:edit</strong> is granted, so “Create clip on Twitch” works while you are live.
            </p>
          ) : (
            <p className="flex items-start gap-2 text-xs text-amber-700">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              No <strong>clips:edit</strong> scope, so the app can read stream data but cannot create clips.
              Reconnect to grant it.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            {twitchSignInReady ? (
              <Button variant="outline" size="sm" onClick={handleConnect} disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                {viaChannel ? 'Sign in with Twitch' : 'Reconnect'}
              </Button>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => onSave(null)} disabled={busy}>
              <Trash2 className="h-4 w-4" />
              Disconnect
            </Button>
            <Button variant="ghost" size="sm" asChild>
              <a href="https://dev.twitch.tv/console/apps" target="_blank" rel="noreferrer noopener">
                <ExternalLink className="h-4 w-4" />
                Twitch app console
              </a>
            </Button>
          </div>

          {error ? (
            <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          ) : null}

          <RealityNote>
            The connection is stored only in this browser. Disconnect on a shared machine when you are done.
          </RealityNote>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Twitch className="h-4 w-4" />
          Twitch
        </CardTitle>
        <CardDescription>
          Start with your channel name — Twitch chat is public, so no login is needed.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {twitchSignInReady ? (
          <div className="space-y-2">
            <Button className="w-full" onClick={handleConnect} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Twitch className="h-4 w-4" />}
              Sign in with Twitch
            </Button>
            <p className="text-xs text-muted-foreground">
              Adds VOD listing and “Create clip on Twitch”. Twitch asks to read chat, read your videos and
              create clips — nothing else.
            </p>
          </div>
        ) : null}

        <div className={twitchSignInReady ? 'space-y-2 border-t pt-4' : 'space-y-2'}>
          <Label htmlFor="connect-channel" className="text-xs">
            {twitchSignInReady ? 'Or just read a channel’s chat' : 'Your Twitch channel'}
          </Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="connect-channel"
              value={channelName}
              onChange={(event) => setChannelName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') handleConnectChannel();
              }}
              placeholder="your_channel"
              autoComplete="off"
            />
            <Button
              variant={twitchSignInReady ? 'outline' : 'default'}
              onClick={handleConnectChannel}
              disabled={busy}
            >
              <Radio className="h-4 w-4" />
              Connect
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Works immediately, with no account or token.
            {twitchSignInReady
              ? ''
              : ' Sign-in — for VODs and creating clips — switches on once the site owner adds the Twitch Client ID.'}
          </p>
        </div>

        {error ? (
          <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        ) : null}

        <details className="rounded-md border px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium">Advanced: paste a token instead</summary>
          <div className="mt-3 space-y-3">
            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="client-id">Client ID</Label>
                <Input
                  id="client-id"
                  value={clientId}
                  onChange={(event) => setClientId(event.target.value)}
                  placeholder="abc123…"
                  autoComplete="off"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="channel-login">Channel login</Label>
                <Input
                  id="channel-login"
                  value={login}
                  onChange={(event) => setLogin(event.target.value)}
                  placeholder="your_channel"
                  autoComplete="off"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="access-token">User access token</Label>
                <Input
                  id="access-token"
                  type="password"
                  value={accessToken}
                  onChange={(event) => setAccessToken(event.target.value)}
                  placeholder="oauth token"
                  autoComplete="off"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={handleVerify} disabled={busy}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Save and verify
              </Button>
              <Button variant="ghost" size="sm" asChild>
                <a href="https://twitchtokengenerator.com/" target="_blank" rel="noreferrer noopener">
                  <ExternalLink className="h-4 w-4" />
                  Get a token
                </a>
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Only needed for a token with extra scopes. Live chat capture works from the channel name alone.
            </p>
          </div>
        </details>
      </CardContent>
    </Card>
  );
}
