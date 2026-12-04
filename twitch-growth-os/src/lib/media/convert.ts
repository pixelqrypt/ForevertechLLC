/**
 * Turn a video the visitor already has into an MP4 the clipper can use.
 *
 * A static site cannot pull a video out of a YouTube (or Twitch) page: those
 * hosts send no CORS headers and do not allow it. What the browser can do is
 * convert a file the visitor owns — an export from YouTube Studio, a screen
 * recording, a downloaded copy — into H.264/AAC MP4, entirely on the device.
 */
import { ffmpegSupported, loadFFmpeg, type LogHandler } from '@/lib/autoclip/ffmpeg';

export interface ConvertRequest {
  file: Blob;
  onProgress?: (ratio: number) => void;
  onLog?: LogHandler;
}

/** True when the browser can already play the file as MP4. */
export function looksLikeMp4(file: { name?: string; type?: string }): boolean {
  if (file.type === 'video/mp4') return true;
  return /\.mp4$/i.test(file.name ?? '');
}

/**
 * Pure argument builder, so the exact command can be unit-tested.
 * `0:a?` keeps the audio when there is one and does not fail on silent video.
 */
export function buildConvertArgs(input: string, output: string): string[] {
  return [
    '-i',
    input,
    '-map',
    '0:v:0',
    '-map',
    '0:a?',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ac',
    '2',
    '-movflags',
    '+faststart',
    output,
  ];
}

/** Convert one video blob to MP4 in the browser. Returns the new blob. */
export async function convertToMp4(request: ConvertRequest): Promise<Blob> {
  if (!ffmpegSupported()) {
    throw new Error('This browser cannot run WebAssembly workers, which the converter needs.');
  }

  const ffmpeg = await loadFFmpeg(request.onLog);
  const stamp = Date.now();
  const input = `convert-${stamp}.bin`;
  const output = `convert-${stamp}.mp4`;

  const progress = request.onProgress;
  const onProgress = (event: { progress: number }) => {
    progress?.(Math.max(0, Math.min(1, event.progress)));
  };
  ffmpeg.on('progress', onProgress);

  try {
    await ffmpeg.writeFile(input, new Uint8Array(await request.file.arrayBuffer()));

    const code = await ffmpeg.exec(buildConvertArgs(input, output));
    if (code !== 0) {
      throw new Error(
        `FFmpeg exited with code ${code}. Check that the file is a video this browser can decode.`,
      );
    }

    const data = await ffmpeg.readFile(output);
    if (typeof data === 'string') throw new Error('FFmpeg returned text instead of a video.');
    const bytes = new Uint8Array(data);
    return new Blob([bytes.buffer as ArrayBuffer], { type: 'video/mp4' });
  } finally {
    ffmpeg.off?.('progress', onProgress as (...args: never[]) => void);
    await Promise.all([
      ffmpeg.deleteFile(input).catch(() => undefined),
      ffmpeg.deleteFile(output).catch(() => undefined),
    ]);
  }
}
