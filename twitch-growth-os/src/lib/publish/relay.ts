import type { PublishPlatform, PublishRequest, PublishResult, RelayConfig } from './types';

interface RelayRow {
  platform?: unknown;
  ok?: unknown;
  id?: unknown;
  url?: unknown;
  message?: unknown;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

/**
 * Send one rendered clip to a relay the user controls.
 *
 * Contract (multipart/form-data, CORS from this origin required):
 *   platforms  JSON array of platform ids
 *   metadata   JSON ClipMetadata
 *   fileName   string
 *   file       the video, last part
 * Auth: `Authorization: Bearer <token>` when a token is configured.
 * Response: {"results":[{"platform":"tiktok","ok":true,"id":"…","url":"…","message":"…"}]}
 */
export async function postToRelay(
  config: RelayConfig,
  request: PublishRequest,
): Promise<PublishResult[]> {
  const endpoint = config.endpoint.trim();
  if (!endpoint) throw new Error('Set a relay endpoint before posting.');
  if (request.platforms.length === 0) throw new Error('Choose at least one platform.');

  const form = new FormData();
  form.set('platforms', JSON.stringify(request.platforms));
  form.set('metadata', JSON.stringify(request.metadata));
  form.set('fileName', request.fileName);
  form.append('file', request.file, request.fileName);

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (config.token?.trim()) headers.Authorization = `Bearer ${config.token.trim()}`;

  let response: Response;
  try {
    response = await fetch(endpoint, { method: 'POST', headers, body: form });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Could not reach the relay at ${endpoint}. It must be online and allow CORS from this origin. ${detail}`,
    );
  }

  const text = await response.text().catch(() => '');
  if (!response.ok) {
    throw new Error(
      `The relay rejected the post (${response.status}). ${text.slice(0, 300) || response.statusText}`,
    );
  }

  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error('The relay did not return JSON. Expected {"results": [...]}.');
  }

  const rows = (payload as { results?: unknown })?.results;
  const list: RelayRow[] = Array.isArray(rows) ? (rows as RelayRow[]) : [];

  return request.platforms.map((platform: PublishPlatform) => {
    const row = list.find((item) => item?.platform === platform);
    if (!row) {
      return {
        platform,
        ok: false,
        message: 'No result returned for this platform.',
      };
    }
    const ok = Boolean(row.ok);
    return {
      platform,
      ok,
      id: asString(row.id),
      url: asString(row.url),
      message: asString(row.message) ?? (ok ? 'Posted.' : 'Failed.'),
    };
  });
}
