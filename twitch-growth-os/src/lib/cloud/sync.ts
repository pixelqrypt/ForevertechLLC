import type { SupabaseClient } from '@supabase/supabase-js';
import { GROWTH_KEYS } from '@/lib/growth/state';
import {
  CLOUD_TABLES,
  countRows,
  fromCloudRows,
  toCloudRows,
  type CloudRows,
  type CloudState,
} from './rows';

/**
 * Cloud copy: sign in with an emailed link, then push this browser's workspace or
 * pull the account's. Pull replaces the local workspace and reloads, which is
 * honest about the conflict rule: the cloud copy wins, wholesale.
 */

export interface CloudUser {
  id: string;
  email: string | null;
}

export async function currentUser(client: SupabaseClient): Promise<CloudUser | null> {
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) return null;
  return { id: data.user.id, email: data.user.email ?? null };
}

export async function sendMagicLink(client: SupabaseClient, email: string): Promise<void> {
  const { error } = await client.auth.signInWithOtp({
    email: email.trim(),
    options: { emailRedirectTo: `${window.location.origin}${window.location.pathname}` },
  });
  if (error) throw new Error(error.message);
}

export async function signOut(client: SupabaseClient): Promise<void> {
  const { error } = await client.auth.signOut();
  if (error) throw new Error(error.message);
}

export async function pushState(
  client: SupabaseClient,
  userId: string,
  state: CloudState,
): Promise<number> {
  const rows = toCloudRows(state, userId);
  for (const key of Object.keys(CLOUD_TABLES) as (keyof typeof CLOUD_TABLES)[]) {
    const { table, conflict } = CLOUD_TABLES[key];
    const { error } = await client.from(table).upsert(rows[key] as never, { onConflict: conflict });
    if (error) throw new Error(`${table}: ${error.message}`);
  }
  return countRows(rows);
}

export async function pullState(client: SupabaseClient, userId: string): Promise<CloudState> {
  const loaded: Partial<CloudRows> = {};
  for (const key of Object.keys(CLOUD_TABLES) as (keyof typeof CLOUD_TABLES)[]) {
    const { table } = CLOUD_TABLES[key];
    const { data, error } = await client.from(table).select('*').eq('owner_id', userId);
    if (error) throw new Error(`${table}: ${error.message}`);
    (loaded as Record<string, unknown>)[key] = data ?? [];
  }
  return fromCloudRows(loaded);
}

/**
 * Write a pulled workspace into localStorage and reload so every hook re-reads it.
 * Only the design-doc collections are touched; credentials and local video files
 * are left exactly as they are on this device.
 */
export function installPulledState(state: CloudState): void {
  const payload: Record<string, unknown> = {
    [GROWTH_KEYS.sessions]: state.sessions,
    [GROWTH_KEYS.ctas]: state.ctas,
    [GROWTH_KEYS.ideas]: state.ideas,
    [GROWTH_KEYS.polls]: state.polls,
    [GROWTH_KEYS.backlog]: state.backlog,
  };
  for (const [key, value] of Object.entries(payload)) {
    window.localStorage.setItem(key, JSON.stringify(value));
  }
  window.location.reload();
}
