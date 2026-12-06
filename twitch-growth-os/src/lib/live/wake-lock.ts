/**
 * Keeps the screen awake while a capture runs.
 *
 * A display that sleeps is one of the ways a screen share quietly stops
 * producing frames while the user is away from the keyboard. The Screen Wake
 * Lock API prevents that; the browser releases the lock whenever the tab is
 * hidden, so this re-requests it when the tab comes back, as long as a capture
 * is still running. Every call is feature-detected and failure is silent — a
 * browser without the API simply clips as before.
 */

interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}

interface WakeLockLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

let wanted = false;
let sentinel: WakeLockSentinelLike | null = null;
let listening = false;

function wakeLockApi(): WakeLockLike | null {
  if (typeof navigator === 'undefined') return null;
  const scope = navigator as unknown as { wakeLock?: WakeLockLike };
  return scope.wakeLock && typeof scope.wakeLock.request === 'function' ? scope.wakeLock : null;
}

export function wakeLockSupported(): boolean {
  return wakeLockApi() !== null;
}

async function request(): Promise<boolean> {
  const api = wakeLockApi();
  if (!api) return false;
  if (sentinel) return true;
  if (typeof document !== 'undefined' && document.hidden) return false;
  try {
    const next = await api.request('screen');
    sentinel = next;
    next.addEventListener('release', () => {
      if (sentinel === next) sentinel = null;
    });
    return true;
  } catch {
    return false;
  }
}

function onVisibilityChange(): void {
  if (!wanted) return;
  if (typeof document === 'undefined' || document.hidden) return;
  void request();
}

export async function holdWakeLock(): Promise<boolean> {
  wanted = true;
  if (!listening && typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
    listening = true;
  }
  return request();
}

export function releaseWakeLock(): void {
  wanted = false;
  if (listening && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', onVisibilityChange);
    listening = false;
  }
  const current = sentinel;
  sentinel = null;
  if (current && !current.released) void current.release().catch(() => undefined);
}
