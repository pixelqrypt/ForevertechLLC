import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Upload,
  Loader2,
  LogOut,
  Mail,
  Database,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { cloudClient, cloudConfig } from '@/lib/cloud/client';
import {
  currentUser,
  installPulledState,
  pullState,
  pushState,
  sendMagicLink,
  signOut,
  type CloudUser,
} from '@/lib/cloud/sync';
import type { GrowthStore } from '@/lib/growth/state';
import { RealityNote } from '../shared/shared';

/**
 * Supabase-backed account + cross-device copy of the workspace.
 *
 * Everything here is inert until VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are
 * present in the build; the card then says exactly what is missing instead of
 * pretending to sync.
 */
export function CloudSyncCard({ growth }: { growth: GrowthStore }) {
  const client = cloudClient();
  const [user, setUser] = useState<CloudUser | null>(null);
  const [email, setEmail] = useState('');
  const [linkSent, setLinkSent] = useState(false);
  const [busy, setBusy] = useState<'link' | 'push' | 'pull' | null>(null);
  const [confirmPull, setConfirmPull] = useState(false);

  useEffect(() => {
    if (!client) return;
    let alive = true;
    void currentUser(client).then((next) => {
      if (alive) setUser(next);
    });
    const { data } = client.auth.onAuthStateChange(() => {
      void currentUser(client).then((next) => {
        if (alive) setUser(next);
      });
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, [client]);

  async function handleLink() {
    if (!client || !email.trim()) return;
    setBusy('link');
    try {
      await sendMagicLink(client, email);
      setLinkSent(true);
      toast.success('Sign-in link sent. Open it on this device to finish signing in.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not send the link.');
    } finally {
      setBusy(null);
    }
  }

  async function handlePush() {
    if (!client || !user) return;
    setBusy('push');
    try {
      const count = await pushState(client, user.id, {
        sessions: growth.sessions,
        ctas: growth.ctas,
        ideas: growth.ideas,
        polls: growth.polls,
        backlog: growth.backlog,
      });
      toast.success(`Pushed ${count} row${count === 1 ? '' : 's'} to your Supabase project.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Push failed.');
    } finally {
      setBusy(null);
    }
  }

  async function handlePull() {
    if (!client || !user) return;
    setBusy('pull');
    try {
      const state = await pullState(client, user.id);
      const total = Object.values(state).reduce((sum, rows) => sum + rows.length, 0);
      if (total === 0) {
        toast.error('Nothing stored in the cloud for this account yet.');
        setConfirmPull(false);
        return;
      }
      installPulledState(state);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Pull failed.');
    } finally {
      setBusy(null);
      setConfirmPull(false);
    }
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Database className="h-4 w-4" />
          Cloud workspace
          <Badge variant="outline" className="ml-1 font-normal">
            {cloudConfig.configured ? (user ? 'signed in' : 'configured') : 'not configured'}
          </Badge>
        </CardTitle>
        <CardDescription>
          Supabase account and a copy of sessions, CTAs, ideas, polls and backlog you can take to
          another device. Video files, Twitch and YouTube tokens never leave this browser.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!cloudConfig.configured ? (
          <>
            <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <div className="space-y-1">
                <p className="font-medium">Cloud sync is off because this build has no Supabase keys.</p>
                <p className="text-xs text-muted-foreground">
                  Set {cloudConfig.missing.join(' and ')} for the Vercel project (and in a local
                  .env for development), then redeploy. Everything else keeps working locally.
                </p>
              </div>
            </div>
            <RealityNote>
              One-time setup: create a Supabase project, paste{' '}
              <code className="mx-1">supabase/migrations/0001_tgos_cloud.sql</code> into its SQL
              editor, and copy the project URL and anon key from Settings → API. Row level security
              restricts every table to its owner.
            </RealityNote>
          </>
        ) : user ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                <span>
                  Signed in as <span className="font-medium">{user.email ?? user.id}</span>
                </span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  if (client)
                    void signOut(client).then(() => {
                      setUser(null);
                      toast.success('Signed out. Local data is untouched.');
                    });
                }}
              >
                <LogOut className="h-4 w-4" /> Sign out
              </Button>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void handlePush()} disabled={busy !== null}>
                {busy === 'push' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                Push this workspace
              </Button>
              {confirmPull ? (
                <>
                  <Button variant="destructive" onClick={() => void handlePull()} disabled={busy !== null}>
                    {busy === 'pull' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    Replace local and reload
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirmPull(false)}>
                    Cancel
                  </Button>
                </>
              ) : (
                <Button variant="outline" onClick={() => setConfirmPull(true)} disabled={busy !== null}>
                  <Download className="h-4 w-4" /> Pull from cloud
                </Button>
              )}
            </div>
            <RealityNote>
              Push upserts every row for this account. Pull replaces the local workspace with the
              cloud copy and reloads, so push first if this device has newer work.
            </RealityNote>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="cloud-email">Email</Label>
                <Input
                  id="cloud-email"
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void handleLink();
                  }}
                  placeholder="you@example.com"
                  autoComplete="email"
                />
              </div>
              <Button onClick={() => void handleLink()} disabled={busy !== null || !email.trim()}>
                {busy === 'link' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Mail className="h-4 w-4" />
                )}
                Email me a sign-in link
              </Button>
            </div>
            {linkSent ? (
              <p className="text-xs text-muted-foreground">
                Link sent. It opens this site and signs you in; then push or pull the workspace.
              </p>
            ) : (
              <RealityNote>
                Passwordless sign-in: Supabase emails a one-time link. Add this site's URL to
                Authentication → URL configuration → Redirect URLs, or the link will bounce.
              </RealityNote>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
