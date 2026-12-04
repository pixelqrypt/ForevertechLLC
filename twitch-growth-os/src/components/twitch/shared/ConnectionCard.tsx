import { useState } from 'react';
import { CheckCircle2, ExternalLink, KeyRound, Loader2, ShieldAlert, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { HelixError, getUser, validateToken } from '@/lib/twitch/helix';
import type { TwitchCredentials } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { RealityNote } from './shared';

export function ConnectionCard({
  credentials,
  onSave,
}: {
  credentials: TwitchCredentials | null;
  onSave: (credentials: TwitchCredentials | null) => void;
}) {
  const [clientId, setClientId] = useState(credentials?.clientId ?? '');
  const [accessToken, setAccessToken] = useState(credentials?.accessToken ?? '');
  const [login, setLogin] = useState(credentials?.login ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function handleVerify() {
    const cleanLogin = login.trim().replace(/^#/, '').toLowerCase();
    if (!clientId.trim() || !accessToken.trim() || !cleanLogin) {
      setError('Client ID, token and channel login are all required.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const validation = await validateToken({
        clientId: clientId.trim(),
        accessToken: accessToken.trim(),
        login: cleanLogin,
      });
      if (validation.clientId !== clientId.trim()) {
        throw new Error('This token was issued for a different Client ID.');
      }

      const user = await getUser(cleanLogin, {
        clientId: clientId.trim(),
        accessToken: accessToken.trim(),
        login: cleanLogin,
      });

      onSave({
        clientId: clientId.trim(),
        accessToken: accessToken.trim(),
        login: user?.login ?? cleanLogin,
        userId: user?.id,
        displayName: user?.displayName ?? validation.login,
        scopes: validation.scopes,
        validatedAt: Date.now(),
      });
      toast.success(`Connected as ${user?.displayName ?? validation.login}`);
    } catch (caught) {
      const message =
        caught instanceof HelixError
          ? caught.message
          : caught instanceof Error
            ? caught.message
            : 'Could not validate the token.';
      setError(message);
    } finally {
      setBusy(false);
    }
  }

  if (credentials) {
    const scopes = credentials.scopes ?? [];
    return (
      <Card className="border-emerald-600/30 bg-emerald-50/40">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            {credentials.displayName || credentials.login}
            <Badge variant="outline" className="ml-1">
              {credentials.login}
            </Badge>
          </CardTitle>
          <CardDescription>
            {scopes.length > 0
              ? `${scopes.length} scope${scopes.length === 1 ? '' : 's'}: ${scopes.join(', ')}`
              : 'Token validated.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {scopes.includes('clips:edit') ? (
            <p className="text-xs text-emerald-700">
              <strong>clips:edit</strong> is granted, so “Create clip on Twitch” works while you are live.
            </p>
          ) : (
            <p className="flex items-start gap-2 text-xs text-amber-700">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              No <strong>clips:edit</strong> scope, so the app can read stream data but cannot create clips. Add
              the scope when you generate the token if you want one-click clipping.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => onSave(null)}>
              <Trash2 className="h-4 w-4" />
              Forget token
            </Button>
            <Button variant="ghost" size="sm" asChild>
              <a
                href="https://dev.twitch.tv/console/apps"
                target="_blank"
                rel="noreferrer noopener"
              >
                <ExternalLink className="h-4 w-4" />
                Twitch app console
              </a>
            </Button>
          </div>
          <RealityNote>
            The token is stored only in this browser’s localStorage and sent per request to this site’s
            <code className="mx-1">/api/twitch</code> proxy. Anyone with access to this browser profile can read
            it — use “Forget token” on shared machines.
          </RealityNote>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="h-4 w-4" />
          Connect Twitch
        </CardTitle>
        <CardDescription>
          Optional. Live chat capture works without it; stream data, VODs and clip creation need a token.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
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
            <a href="https://twitchtokengenerator.com/" target="_blank" rel="noreferrer noopener">
              <ExternalLink className="h-4 w-4" />
              Get a token
            </a>
          </Button>
        </div>

        <RealityNote>
          The token never goes into this site’s code or build. Requests are proxied same-origin because Twitch
          does not allow browser calls to the Helix API. Scopes used: <code>clips:edit</code> for clip creation
          and <code>chat:read</code> for authenticated chat. Live chat capture below works anonymously without
          any token.
        </RealityNote>
      </CardContent>
    </Card>
  );
}
