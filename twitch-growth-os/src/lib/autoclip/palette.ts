/**
 * Pull an accent colour out of a still (a screenshot, a cover, a frame export).
 * Used by the brand template so captions match the channel instead of a preset.
 */

/** Bucket RGBA pixels into 4 bits per channel and pick the most common vivid colour. */
export function pickAccent(pixels: Uint8ClampedArray | Uint8Array, fallback = '#7c3aed'): string {
  const buckets = new Map<number, { r: number; g: number; b: number; count: number }>();

  for (let index = 0; index + 3 < pixels.length; index += 4) {
    const alpha = pixels[index + 3];
    if (alpha < 200) continue;
    const r = pixels[index];
    const g = pixels[index + 1];
    const b = pixels[index + 2];

    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const saturation = max === 0 ? 0 : (max - min) / max;
    // Skip greys, near-black and blown-out highlights: they make dull outlines.
    if (saturation < 0.25 || max < 40 || min > 235) continue;

    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      bucket.count += 1;
    } else {
      buckets.set(key, { r, g, b, count: 1 });
    }
  }

  if (buckets.size === 0) return fallback;

  const best = [...buckets.values()].sort((a, b) => b.count - a.count)[0];
  const toHex = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value / best.count)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(best.r)}${toHex(best.g)}${toHex(best.b)}`;
}

/** Read a dropped image at low resolution and return its accent colour. */
export async function extractAccent(file: Blob, fallback = '#7c3aed'): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 96;
    const context = canvas.getContext('2d');
    if (!context) return fallback;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    return pickAccent(data, fallback);
  } finally {
    bitmap.close?.();
  }
}
