/**
 * Floating camera overlay for clips.
 *
 * The camera picture is drawn under the captions, title and address, and like
 * the logo it is burned into the MP4 by the local FFmpeg engine. The shape mask
 * is a small black/white PNG built in the browser: white keeps the picture,
 * black makes it transparent. FFmpeg's alphamerge uses it as the alpha layer.
 */

export type CameraLayout = 'off' | 'square' | 'circle' | 'reel';

export const CAMERA_LAYOUT_KEY = 'tgos.camera.overlay.v1';

export const CAMERA_LAYOUTS: { id: CameraLayout; label: string; hint: string }[] = [
  { id: 'off', label: 'Off', hint: 'No floating camera.' },
  { id: 'square', label: 'Square', hint: 'Rounded square in the top-right corner.' },
  { id: 'circle', label: 'Circle', hint: 'Round bubble in the top-right corner.' },
  {
    id: 'reel',
    label: 'Talking head Reel',
    hint: 'Tall 9:16 rounded card on the right, like a mini Reel.',
  },
];

export function isCameraLayout(value: unknown): value is CameraLayout {
  return value === 'off' || value === 'square' || value === 'circle' || value === 'reel';
}

function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

/**
 * Where the camera picture sits on a clip of this size. Square and circle sit
 * in the top-right corner (the address and logo are top-left, captions are
 * lower down). The Reel card is a tall 9:16 rectangle on the right.
 */
export function cameraOverlayBox(
  layout: Exclude<CameraLayout, 'off'>,
  width: number,
  height: number,
): { x: number; y: number; width: number; height: number } {
  const margin = Math.max(8, Math.round(width * 0.035));
  if (layout === 'square' || layout === 'circle') {
    const size = even(Math.min(width, height) * 0.3);
    return {
      x: even(width - size - margin),
      y: even(margin),
      width: size,
      height: size,
    };
  }
  let cardHeight = even(height * 0.52);
  let cardWidth = even((cardHeight * 9) / 16);
  const maxWidth = width - margin * 2;
  if (cardWidth > maxWidth) {
    cardWidth = even(maxWidth);
    cardHeight = even((cardWidth * 16) / 9);
  }
  return {
    x: even(width - cardWidth - margin),
    y: even(margin),
    width: cardWidth,
    height: cardHeight,
  };
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Build the black/white shape mask for FFmpeg alphamerge. White keeps the
 * camera picture; black hides it. Returns null when the browser cannot draw.
 */
export async function makeCameraMask(
  layout: Exclude<CameraLayout, 'off'>,
  width: number,
  height: number,
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(width));
  canvas.height = Math.max(2, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  if (layout === 'circle') {
    ctx.beginPath();
    ctx.ellipse(canvas.width / 2, canvas.height / 2, canvas.width / 2, canvas.height / 2, 0, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const radius =
      layout === 'square'
        ? Math.round(Math.min(canvas.width, canvas.height) * 0.1)
        : Math.round(canvas.width * 0.07);
    roundedRectPath(ctx, 0, 0, canvas.width, canvas.height, radius);
    ctx.fill();
  }
  let blob: Blob | null = null;
  try {
    blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((made) => resolve(made), 'image/png');
    });
  } catch {
    blob = null;
  }
  return blob;
}

/** Browser recorder codecs for a camera-only stream (no microphone). */
const CAMERA_RECORD_MIMES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4',
];

/** First camera recorder MIME type this browser accepts, if any. */
export function pickCameraRecorderMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return CAMERA_RECORD_MIMES.find((type) => MediaRecorder.isTypeSupported(type));
}

/** Plain words for a camera source, used next to its preview. */
export function cameraSourceLabel(blob: Blob | null): string {
  if (!blob) return 'No camera picture yet.';
  if (blob.type.startsWith('image/')) return 'Photo — it stays still on every clip.';
  return 'Camera clip — it loops on every cut.';
}
