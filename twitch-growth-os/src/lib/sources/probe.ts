export interface ProbeResult {
  durationS: number | null;
  width: number | null;
  height: number | null;
  /** JPEG data URL captured from the video, when the browser allows it. */
  thumbnailUrl: string | null;
}

const EMPTY: ProbeResult = { durationS: null, width: null, height: null, thumbnailUrl: null };
const TIMEOUT_MS = 8_000;

function loadMetadata(src: string, crossOrigin: boolean): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;
    if (crossOrigin) video.crossOrigin = 'anonymous';

    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('Timed out reading the video.'));
    }, TIMEOUT_MS);

    function cleanup() {
      window.clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.onseeked = null;
    }

    video.onloadedmetadata = () => {
      cleanup();
      resolve(video);
    };
    video.onerror = () => {
      cleanup();
      reject(new Error('The browser could not read this video.'));
    };

    video.src = src;
  });
}

function captureFrame(video: HTMLVideoElement): Promise<string | null> {
  return new Promise((resolve) => {
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    const target = Math.min(1, duration > 0 ? duration / 2 : 0);

    const draw = () => {
      try {
        const canvas = document.createElement('canvas');
        const width = 320;
        const ratio = video.videoHeight > 0 ? video.videoHeight / video.videoWidth : 0.5625;
        canvas.width = width;
        canvas.height = Math.max(1, Math.round(width * ratio));
        const context = canvas.getContext('2d');
        if (!context) {
          resolve(null);
          return;
        }
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.7));
      } catch {
        // Canvas is tainted when the server does not allow CORS reads.
        resolve(null);
      }
    };

    if (target <= 0) {
      draw();
      return;
    }
    video.onseeked = () => {
      video.onseeked = null;
      draw();
    };
    try {
      video.currentTime = target;
    } catch {
      draw();
    }
  });
}

async function probeElement(video: HTMLVideoElement): Promise<ProbeResult> {
  const durationS = Number.isFinite(video.duration) ? video.duration : null;
  const width = video.videoWidth || null;
  const height = video.videoHeight || null;
  const thumbnailUrl = await captureFrame(video);
  video.removeAttribute('src');
  video.load();
  return { durationS, width, height, thumbnailUrl };
}

/** Probe a remote URL the browser can play (direct mp4/webm, etc.). */
export async function probeUrl(url: string): Promise<ProbeResult> {
  let video: HTMLVideoElement | null = null;
  try {
    video = await loadMetadata(url, true);
    return await probeElement(video);
  } catch {
    if (!video) {
      try {
        video = await loadMetadata(url, false);
        return await probeElement(video);
      } catch {
        return EMPTY;
      }
    }
    return EMPTY;
  }
}

/** Probe a local File object (and capture a frame for the card). */
export async function probeFile(file: File): Promise<ProbeResult> {
  const url = URL.createObjectURL(file);
  try {
    const video = await loadMetadata(url, false);
    return await probeElement(video);
  } catch {
    return EMPTY;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Probe a blob already stored in IndexedDB. */
export async function probeBlob(blob: Blob): Promise<ProbeResult> {
  const url = URL.createObjectURL(blob);
  try {
    const video = await loadMetadata(url, false);
    return await probeElement(video);
  } catch {
    return EMPTY;
  } finally {
    URL.revokeObjectURL(url);
  }
}
