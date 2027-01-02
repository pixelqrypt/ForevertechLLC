/**
 * The sign-in strip under the title, on every tab.
 *
 * A visitor who opened the site saw the recorder first and the connect buttons
 * far below it, so the Google button looked missing. This strip is above the
 * fold, says in one line what each sign-in switches on, and keeps the Google
 * and Kick buttons visible even while the site still needs their public value.
 * Twitch, Kick and Google each show the signed-in channel name the same way.
 */
import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Loader2,
  LogOut,
  Plug,
  Twitch,
  Youtube,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  consumeGoogleSetupOpen,
  googleClientIdIsStored,
  googleSignInReady,
  resetGoogleConnection,
  saveGoogleClientId,
} from '@/lib/connections/google-oauth';
import {
  hasPendingKickSignIn,
  kickClientIdIsStored,
  kickSignInReady,
  resetKickConnection,
  resumeKickSignIn,
  saveKickClientId,
} from '@/lib/connections/kick-oauth';
import { signInWithGoogle, signInWithKick, signInWithTwitch } from '@/lib/connections/signin';
import { twitchSignInReady } from '@/lib/connections/twitch-oauth';
import { errorText } from '@/lib/utils';
import type {
  KickCredentials,
  TwitchCredentials,
  YouTubeCredentials,
} from '@/types/twitch-growth';
import { toast } from 'sonner';

/** Kick's green K mark, since the icon set has no Kick logo. */
function KickMark({ className = 'h-3.5 w-3.5' }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex ${className} items-center justify-center rounded-sm bg-[#53fc18] text-[9px] font-black leading-none text-black`}
    >
      K
    </span>
  );
}

export function SignInBar({
  youtube,
  twitch,
  kick,
  onSaveYouTube,
  onSaveTwitch,
  onSaveKick,
  onOpenTab,
}: {
  youtube: YouTubeCredentials | null;
  twitch: TwitchCredentials | null;
  kick: KickCredentials | null;
  onSaveYouTube: (credentials: YouTubeCredentials | null) => void;
  onSaveTwitch: (credentials: TwitchCredentials | null) => void;
  onSaveKick: (credentials: KickCredentials | null) => void;
  onOpenTab: (tab: string) => void;
}) {
  const [busy, setBusy] = useState<'google' | 'twitch' | 'kick' | null>(null);
  const [error, setError] = useState('');
  const [setupOpen, setSetupOpen] = useState(false);
  const [pastedId, setPastedId] = useState('');
  const [kickSetupOpen, setKickSetupOpen] = useState(false);
  const [kickPastedId, setKickPastedId] = useState('');

  const youtubeIn = Boolean(youtube?.accessToken);
  const twitchIn = Boolean(twitch);
  const kickIn = Boolean(kick?.accessToken);

  // Reset Google reloads the page and leaves a flag, so the Client ID field
  // opens right away and a new Google client can be pasted.
  useEffect(() => {
    if (consumeGoogleSetupOpen()) setSetupOpen(true);
  }, []);

  // A sign-in that ran in this tab (the sign-in window was blocked) finishes
  // here when Kick sends the tab back with a code.
  useEffect(() => {
    if (!hasPendingKickSignIn()) return;
    let active = true;
    setBusy('kick');
    void resumeKickSignIn()
      .then((next) => {
        if (!active || !next) return;
        onSaveKick(next);
        toast.success(
          next.channelSlug || next.login
            ? `Connected to Kick channel ${next.channelSlug || next.login}.`
            : 'Kick connected.',
        );
      })
      .catch((caught) => {
        if (active) setError(errorText(caught, 'Could not finish the Kick sign-in.'));
      })
      .finally(() => {
        if (active) setBusy(null);
      });
    return () => {
      active = false;
    };
    // Runs once on mount; the credentials setter does not change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Signs in with Google. Always opens Google's account picker, so the user can
   * choose a different account instead of reusing the one from last time.
   */
  async function signInGoogle() {
    setBusy('google');
    setError('');
    try {
      const credentials = await signInWithGoogle({ selectAccount: true });
      onSaveYouTube(credentials);
      toast.success(
        credentials.channelTitle ? `Connected to ${credentials.channelTitle}.` : 'YouTube connected.',
      );
    } catch (caught) {
      setError(errorText(caught, 'Could not finish the Google sign-in.'));
    } finally {
      setBusy(null);
    }
  }

  /**
   * Full Google reset: revokes the token, forgets YouTube, the saved Client ID
   * (the old client) and the YouTube destination in this browser, then reloads.
   */
  function resetGoogle() {
    void resetGoogleConnection(youtube);
  }

  async function signInTwitch() {
    setBusy('twitch');
    setError('');
    try {
      const next = await signInWithTwitch();
      onSaveTwitch(next);
      toast.success(`Connected as ${next.displayName ?? next.login}`);
    } catch (caught) {
      setError(errorText(caught, 'Could not finish the Twitch sign-in.'));
    } finally {
      setBusy(null);
    }
  }

  /**
   * Signs in with Kick. The window opens Kick's own page, so the person picks
   * the Kick account and channel there, the same way Twitch and Google do.
   */
  async function signInKick(switchAccount = false) {
    setBusy('kick');
    setError('');
    try {
      const next = await signInWithKick({ switchAccount });
      onSaveKick(next);
      toast.success(
        next.channelSlug || next.login
          ? `Connected to Kick channel ${next.channelSlug || next.login}.`
          : 'Kick connected.',
      );
    } catch (caught) {
      setError(errorText(caught, 'Could not finish the Kick sign-in.'));
    } finally {
      setBusy(null);
    }
  }

  /**
   * Full Kick reset: revokes the token, forgets the Kick channel and the saved
   * Kick Client ID in this browser, then reloads clean.
   */
  function resetKick() {
    void resetKickConnection(kick);
  }

  /** Owner-only, one time: switches Kick sign-in on in this browser. */
  function usePastedKickId() {
    const clean = kickPastedId.trim();
    if (clean.length < 8 || /\s/.test(clean)) {
      setError('That does not look like a Kick Client ID. Copy the Client ID from your Kick app.');
      return;
    }
    setError('');
    saveKickClientId(clean);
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
          Google turns on YouTube posting and live chat. Twitch turns on broadcasts, clips and
          clipping. Kick links your Kick channel.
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
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => void signInGoogle()}
                disabled={busy !== null}
                title="Open Google's account picker and choose another account"
              >
                {busy === 'google' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Youtube className="h-3.5 w-3.5" />
                )}
                Switch Google account
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={resetGoogle}
                title="Revoke the Google token, forget YouTube and the saved Google Client ID in this browser, then reload"
              >
                Sign out Google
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
            <span className="flex items-center gap-1.5">
              <Badge variant="secondary" className="h-8 gap-1.5 px-2.5">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <Twitch className="h-3.5 w-3.5" />
                {twitch?.displayName || twitch?.login}
              </Badge>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={() => onSaveTwitch(null)}
              >
                Sign out
              </Button>
            </span>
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

          {kickIn ? (
            <span className="flex items-center gap-1.5">
              <Badge variant="secondary" className="h-8 gap-1.5 px-2.5">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <KickMark />
                {kick?.channelSlug || kick?.displayName || kick?.login || 'Kick'}
              </Badge>
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => void signInKick(true)}
                disabled={busy !== null}
                title="Open Kick sign-in again and choose another Kick account or channel. To use another Kick account, sign out of kick.com in this browser first."
              >
                {busy === 'kick' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <KickMark />
                )}
                Switch Kick account
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2 text-xs"
                onClick={resetKick}
                title="Revoke the Kick token, forget the Kick channel and the saved Kick Client ID in this browser, then reload"
              >
                Sign out Kick
              </Button>
            </span>
          ) : kickSignInReady ? (
            <Button
              size="sm"
              variant="outline"
              className="h-8"
              onClick={() => void signInKick(false)}
              disabled={busy !== null}
            >
              {busy === 'kick' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <KickMark />
              )}
              Sign in with Kick
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="h-8 border-amber-500/60 text-amber-800"
              onClick={() => setKickSetupOpen((open) => !open)}
            >
              <AlertTriangle className="h-3.5 w-3.5" />
              Turn on Kick sign-in
            </Button>
          )}

          <Button
            size="sm"
            variant="ghost"
            className="h-8 text-xs"
            onClick={resetGoogle}
            title="Reset Google: revoke the token, forget YouTube, the saved Google Client ID and the YouTube destination in this browser, then reload"
          >
            <LogOut className="h-3.5 w-3.5" />
            Reset Google
          </Button>

          <Button size="sm" variant="ghost" className="h-8" onClick={() => onOpenTab('studio')}>
            Where clips go
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {setupOpen ? (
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
              <strong>Authorized JavaScript origins</strong>. Add no redirect URI. Enable{' '}
              <strong>YouTube Data API v3</strong> in that project.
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
            <p>
              Sign-in in this browser uses the Client ID you pasted. Add it in Vercel as{' '}
              <code>VITE_GOOGLE_CLIENT_ID</code> so every visitor gets it. To use a different Google
              client, press Reset Google above (it forgets this saved Client ID), then paste the new
              Client ID.
            </p>
          ) : null}
        </div>
      ) : null}

      {!kickSignInReady && kickSetupOpen ? (
        <div className="mt-3 space-y-2 rounded-lg border border-[#53fc18]/60 bg-[#53fc18]/10 px-3 py-2.5 text-[12px]">
          <p className="font-medium">
            Kick sign-in uses a Kick app: the Client ID is public, and the Client Secret stays in
            Vercel.
          </p>
          <ol className="list-decimal space-y-1 pl-4">
            <li>
              In Kick, turn on two-factor authentication, then open{' '}
              <a
                className="underline underline-offset-2"
                href="https://kick.com/settings/developer"
                target="_blank"
                rel="noreferrer noopener"
              >
                Developer settings
              </a>{' '}
              and create an app.
            </li>
            <li>
              Add <code>{typeof window === 'undefined' ? '' : window.location.origin}/</code> as the
              Redirect URL. Kick compares it exactly. Turn on the <code>user:read</code> scope.
              Sign-in asks for that one scope only.
            </li>
            <li>
              Paste the Client ID here — it switches on in this browser straight away. To switch it
              on for everyone, add <code>VITE_KICK_CLIENT_ID</code> and{' '}
              <code>KICK_CLIENT_SECRET</code> in Vercel, then redeploy.
            </li>
          </ol>
          <div className="flex flex-wrap items-end gap-2 pt-1">
            <div className="min-w-[16rem] flex-1 space-y-1">
              <Label htmlFor="kick-client-id" className="text-[11px]">
                Site owner: paste the Kick Client ID
              </Label>
              <Input
                id="kick-client-id"
                value={kickPastedId}
                onChange={(event) => setKickPastedId(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') usePastedKickId();
                }}
                placeholder="Kick app Client ID"
                autoComplete="off"
                className="h-8 bg-white text-xs"
              />
            </div>
            <Button size="sm" className="h-8" onClick={usePastedKickId}>
              Save and switch on
            </Button>
            <Button size="sm" variant="ghost" className="h-8" asChild>
              <a
                href="https://kick.com/settings/developer"
                target="_blank"
                rel="noreferrer noopener"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Kick developer
              </a>
            </Button>
          </div>
          {kickClientIdIsStored ? (
            <p>
              Sign-in is switched on from this browser. Add the Client ID and{' '}
              <code>KICK_CLIENT_SECRET</code> in Vercel so every visitor gets it. The token exchange
              still needs <code>KICK_CLIENT_SECRET</code> in Vercel.
            </p>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="mt-2 text-xs text-destructive">{error}</p> : null}
    </section>
  );
}
