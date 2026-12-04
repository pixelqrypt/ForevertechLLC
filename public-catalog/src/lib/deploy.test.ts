import { describe, expect, it } from 'vitest';
import { checkSupabase, detectProvider, resolvePort, supabaseEnv } from './deploy';

describe('detectProvider', () => {
  it('reads the host markers', () => {
    expect(detectProvider({ VERCEL: '1' } as NodeJS.ProcessEnv)).toBe('vercel');
    expect(detectProvider({ RENDER: 'true' } as NodeJS.ProcessEnv)).toBe('render');
    expect(detectProvider({ RENDER_SERVICE_ID: 'srv-1' } as NodeJS.ProcessEnv)).toBe('render');
    expect(detectProvider({} as NodeJS.ProcessEnv)).toBe('local');
  });

  it('prefers vercel when both markers are present', () => {
    expect(detectProvider({ VERCEL: '1', RENDER: 'true' } as NodeJS.ProcessEnv)).toBe('vercel');
  });
});

describe('resolvePort', () => {
  it('uses the injected PORT and falls back to 3001', () => {
    expect(resolvePort({ PORT: '10000' } as NodeJS.ProcessEnv)).toBe(10000);
    expect(resolvePort({ PORT: 'nope' } as NodeJS.ProcessEnv)).toBe(3001);
    expect(resolvePort({} as NodeJS.ProcessEnv)).toBe(3001);
  });
});

describe('supabaseEnv', () => {
  it('accepts both public and server-only names', () => {
    expect(
      supabaseEnv({
        NEXT_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co/',
        SUPABASE_SERVICE_ROLE_KEY: 'service',
      } as NodeJS.ProcessEnv),
    ).toEqual({ url: 'https://abc.supabase.co', key: 'service' });

    expect(
      supabaseEnv({ SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_SERVICE_KEY: 'legacy' } as NodeJS.ProcessEnv),
    ).toEqual({ url: 'https://abc.supabase.co', key: 'legacy' });
  });

  it('returns null unless both halves are present', () => {
    expect(supabaseEnv({ NEXT_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co' } as NodeJS.ProcessEnv)).toBeNull();
    expect(supabaseEnv({} as NodeJS.ProcessEnv)).toBeNull();
  });
});

describe('checkSupabase', () => {
  it('reports not-configured without touching the network', async () => {
    const health = await checkSupabase({} as NodeJS.ProcessEnv);
    expect(health).toEqual({
      status: 'not-configured',
      configured: false,
      reachable: false,
      latencyMs: null,
      error: null,
    });
  });

  it('reports unreachable when the project cannot be reached', async () => {
    const health = await checkSupabase(
      {
        NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:9',
        SUPABASE_SERVICE_ROLE_KEY: 'test',
      } as NodeJS.ProcessEnv,
      500,
    );
    expect(health.configured).toBe(true);
    expect(health.reachable).toBe(false);
    expect(health.status).toBe('unreachable');
    expect(typeof health.error).toBe('string');
  });
});
