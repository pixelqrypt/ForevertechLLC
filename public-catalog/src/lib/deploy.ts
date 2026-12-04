/**
 * Deployment plumbing for the three hosts this backend targets:
 *
 *   Vercel  — Next.js app + API routes as serverless functions
 *   Render  — the same app as a long-lived web service (PORT is injected)
 *   Supabase — Postgres/auth behind both, reached over its REST API
 *
 * Nothing here holds a secret: it only reports whether the environment it is
 * running in has been wired up, which is what /api/health exposes.
 */

export type DeployProvider = 'vercel' | 'render' | 'local';

export function detectProvider(env: NodeJS.ProcessEnv = process.env): DeployProvider {
  if (env.VERCEL) return 'vercel';
  if (env.RENDER || env.RENDER_SERVICE_ID) return 'render';
  return 'local';
}

/** The port the app is actually serving on. Render and Docker inject PORT. */
export function resolvePort(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number(env.PORT);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 3001;
}

export interface SupabaseHealth {
  status: 'ok' | 'not-configured' | 'unreachable';
  configured: boolean;
  reachable: boolean;
  /** Round trip to the REST endpoint, when one was attempted. */
  latencyMs: number | null;
  error: string | null;
}

export function supabaseEnv(env: NodeJS.ProcessEnv = process.env): { url: string; key: string } | null {
  const url = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const key = (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_KEY || '').trim();
  if (!url || !key) return null;
  return { url, key };
}

/**
 * Bounded probe so a slow or paused Supabase project can never hang a Render
 * health check. The process is "healthy" without Supabase; the report says which
 * capability is missing instead of failing the whole service.
 */
export async function checkSupabase(
  env: NodeJS.ProcessEnv = process.env,
  timeoutMs = 1500,
): Promise<SupabaseHealth> {
  const config = supabaseEnv(env);
  if (!config) {
    return { status: 'not-configured', configured: false, reachable: false, latencyMs: null, error: null };
  }

  const startedAt = Date.now();
  try {
    const response = await fetch(`${config.url}/rest/v1/`, {
      method: 'GET',
      headers: { apikey: config.key, Authorization: `Bearer ${config.key}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return {
      status: response.ok ? 'ok' : 'unreachable',
      configured: true,
      reachable: response.ok,
      latencyMs: Date.now() - startedAt,
      error: response.ok ? null : `HTTP ${response.status}`,
    };
  } catch (error) {
    return {
      status: 'unreachable',
      configured: true,
      reachable: false,
      latencyMs: Date.now() - startedAt,
      error: error instanceof Error ? error.message : 'fetch failed',
    };
  }
}
