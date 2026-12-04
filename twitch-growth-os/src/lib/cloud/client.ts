import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Supabase is optional. Without VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY the
 * app stays local-first and every cloud control says so; with them, the Ops tab
 * can sign the host in and copy the workspace between devices.
 *
 * The anon key is designed to be public: row level security in
 * supabase/migrations/0001_tgos_cloud.sql is what protects each host's rows.
 */

const url = String(import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const anonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();

export const cloudConfig = {
  url,
  configured: url.length > 0 && anonKey.length > 0,
  missing: [
    ...(url.length > 0 ? [] : ['VITE_SUPABASE_URL']),
    ...(anonKey.length > 0 ? [] : ['VITE_SUPABASE_ANON_KEY']),
  ],
} as const;

let cached: SupabaseClient | null = null;

export function cloudClient(): SupabaseClient | null {
  if (!cloudConfig.configured) return null;
  if (!cached) {
    cached = createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
    });
  }
  return cached;
}
