/**
 * The sign-in strip under the title, on every tab.
 *
 * A visitor who opened the site saw the recorder first and the connect buttons
 * far below it, so the Google button looked missing. This strip is above the
 * fold, says in one line what each sign-in switches on, and keeps the Google
 * button visible even while the site still needs its one public value.
 */
import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plug,
  Twitch,
  Youtube,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  connectGoogle,
  googleClientIdIsStored,
  googleSignInReady,
  saveGoogleClientId,
} from '@/lib/connections/google-oauth';
import { connectTwitch, twitchSignInReady } from '@/lib/connections/twitch-oauth';
import { fetchMyChannel } from '@/lib/youtube/api';
import type { TwitchCredentials, YouTubeCredentials } from '@/types/twitch-growth';
import { toast } from 'sonner';

function errorText(caught: unknown, fallback: string): string {
  if (caught instanceof Error && caught.message) return caught.message;
  return fallback;
}

export function SignInBar({
  youtube,
  twitch,
  onSaveYouTube,
  onSaveTwitch,
  onOpenTab,
}: {
  youtube: YouTubeCredentials | null;
  twitch: TwitchCredentials | null;
  onSaveYouTube: (credentials: YouTubeCredentials | null) => void;
  onSaveTwitch: (credentials: TwitchCredentials | null) => void;
  onOpenTab: (tab: string) => void;
}) {
  const [busy, setBusy] = useState<'google' | 'twitch' | null>(null);
  const [error, setError] = useState('');
  const [setupOpen, setSetupOpen] = useState(false);
  const [pastedId, setPastedId] = useState('');

  const youtubeIn = Boolean(youtube?.accessToken);
  const twitchIn = Boolean(twitch);

  async function signInGoogle() {
    setBusy('google');
    setError('');
    try {
      const token = await connectGoogle();
      const draft: YouTubeCredentials = {
        apiKey: '',
        accessToken: token.accessToken,
        authKind: 'oauth',
        expiresAt: token.expiresAt,
      };
      const channel = await fetchMyChannel(draft).catch(() => null);
      onSaveYouTube({
        ...draft,
        channelTitle: channel?.title,
        channelId: channel?.id,
        validatedAt: Date.now(),
      });
      toast.success(channel ? `Connected to ${channel.title}.` : 'YouTube connected.');
    } catch (caught) {
      setError(errorText(caught, 'Could not finish the Google sign-in.'));
    } finally {
      setBusy(null);
    }
  }

  async function signInTwitch() {
    setBusy('twitch');
    setError('');
    try {
      const next = await connectTwitch();
      onSaveTwitch(next);
      toast.success(`Connected as ${next.displayName ?? next.login}`);
    } catch (caught) {
      setError(errorText(caught, 'Could not finish the Twitch sign-in.'));
    } finally {
      setBusy(null);
    }
  }

  /** Owner-only, one time: makes the Google button work without a redeploy. */
  function usePastedId() {
    const clean = pastedId.trim();
    if (!clean.endsWith('.apps.googleusercontent.com')) {
      setError('That does not look like a Google Client ID — it ends with .apps.googleusercontent.com.');
      return;
    }
    setError('');
    saveGoogleClientId(clean);
  }

  return (
    <section aria-labelledby="signin-heading" className="rounded-xl border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id="signin-heading" className="flex items-center gap-2 text-sm font-semibold">
          <Plug className="h-4 w-4" />
          Sign in
        </h2>
        <p className="text-xs text-muted-foreground">
          Google turns on YouTube posting. Twitch turns on broadcasts and clipping.
        </p>

        <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
          {youtubeIn ? (
            <span className="flex items-center gap-1.5">
              <Badge variant="secondary" className="h-8 gap-1.5 px-2.5">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <Youtube className="h-3.5 w-3.5" />
                {youtube?.channelTitle || 'YouTube'}
              </Badge>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => onSaveYouTube(null)}
              >
                Sign out
              </Button>
            </span>
          ) : googleSignInReady ? (
            <Button
              size="sm"
              className="h-8"
              onClick={() => void signInGoogle()}
              disabled={busy !== null}
            >
              {busy === 'google' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Youtube className="h-3.5 w-3.5" />
              )}
              Sign in with Google
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="h-8 border-amber-500/60 text-amber-800"
              onClick={() => setSetupOpen((open) => !open)}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              Turn on Google sign-in
            </Button>
          )}

          {twitchIn ? (
            <Badge variant="secondary" className="h-8 gap-1.5 px-2.5">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <Twitch className="h-3.5 w-3.5" />
              {twitch?.displayName || twitch?.login}
            </Badge>
          ) : twitchSignInReady ? (
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              onClick={() => void signInTwitch()}
              disabled={busy !== null}
            >
              {busy === 'twitch' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Twitch className="h-3.5 w-3.5" />
              )}
              Sign in with Twitch
            </Button>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              className="h-8"
              onClick={() => onOpenTab('live')}
            >
              <Twitch className="h-3.5 w-3.5" />
              Twitch channel
            </Button>
          )}

          <Button size="sm" variant="ghost" className="h-8" onClick={() => onOpenTab('studio')}>
            Where clips go
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {!googleSignInReady && setupOpen ? (
        <div className="mt-3 space-y-2 rounded-lg border border-amber-500/40 bg-amber-50 px-3 py-2.5 text-[12px] text-amber-900">
          <p className="font-medium">
            The Google button needs one public value. It is not a secret and there is no server
            work.
          </p>
          <ol className="list-decimal space-y-1 pl-4">
            <li>
              In Google Cloud, open{' '}
              <a
                className="underline underline-offset-2"
                href="https://console.cloud.google.com/apis/credentials"
                target="_blank"
                rel="noreferrer noopener"
              >
                Credentials
              </a>{' '}
              and create an OAuth client of type <strong>Web application</strong>.
            </li>
            <li>
              Add <code>{typeof window === 'undefined' ? '' : window.location.origin}</code> under{' '}
              <strong>Authorised JavaScript origins</strong>, and enable <strong>YouTube Data API v3</strong>{' '}
              in that project.
            </li>
            <li>
              Paste the Client ID here — it switches on in this browser straight away. To switch it
              on for everyone, add the same value in Vercel as <code>VITE_GOOGLE_CLIENT_ID</code> and
              redeploy.
            </li>
          </ol>
          <div className="flex flex-wrap items-end gap-2 pt-1">
            <div className="min-w-[16rem] flex-1 space-y-1">
              <Label htmlFor="google-client-id" className="text-[11px]">
                Site owner: paste the Client ID (ends with .apps.googleusercontent.com)
              </Label>
              <Input
                id="google-client-id"
                value={pastedId}
                onChange={(event) => setPastedId(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') usePastedId();
                }}
                placeholder="1234567890-abc123.apps.googleusercontent.com"
                autoComplete="off"
                className="h-8 bg-white text-xs"
              />
            </div>
            <Button size="sm" className="h-8" onClick={usePastedId}>
              Save and switch on
            </Button>
            <Button size="sm" variant="ghost" className="h-8" asChild>
              <a
                href="https://console.cloud.google.com/apis/credentials"
                target="_blank"
                rel="noreferrer noopener"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Google Cloud
              </a>
            </Button>
          </div>
          {googleClientIdIsStored ? (
            <p>Sign-in is switched on from this browser. Add it in Vercel so every visitor gets it.</p>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="mt-2 text-xs text-destructive">{error}</p> : null}
    </section>
  );
}
