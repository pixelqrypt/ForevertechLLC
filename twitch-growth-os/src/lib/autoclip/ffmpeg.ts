/**
 * ffmpeg.wasm wrapper: one lazy instance, real cut/reframe/caption renders.
 *
 * The core is the single-threaded @ffmpeg/core build, which needs no
 * SharedArrayBuffer and therefore no COOP/COEP headers. It is loaded from a CDN
 * on first render (~32 MB); nothing is bundled into the app.
 */
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';
import { ASPECTS, type AspectChoice, type BurnedInfo, type Cue } from './types';
import { buildMemeAss, memeIsEmpty, type MemeText } from './meme';
import { soundWav, type SoundEffectId } from './sound';
import { BRAND_FONT_FILE, BRAND_LOGO_FILE, brandLogoBox, buildBrandAss } from './brand';
import { cameraOverlayBox, makeCameraMask, type CameraLayout } from './camera-overlay';

// The loader and its worker are bundled (a cross-origin worker cannot be built);
// only the 32 MB core comes from a CDN, fetched into blob URLs. The ESM core is
// required: ffmpeg's worker is a module worker, so it `import()`s the core
// instead of importScripts(), and a UMD bundle cannot be imported.
const CORE_BASE = 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/esm';
// The fonts and the logo ship with the site (public/), so a captioned or
// bannered clip never depends on a CDN being up.
const ASSET_BASE = (import.meta.env?.BASE_URL as string | undefined) ?? '/';
const assetUrl = (path: string): string =>
  `${ASSET_BASE.endsWith('/') ? ASSET_BASE : `${ASSET_BASE}/`}${path}`;
const FONT_URL = assetUrl('fonts/DejaVuSans-Bold.ttf');
const BRAND_FONT_URL = assetUrl('fonts/Orbitron.ttf');
const LOGO_URL = assetUrl('icon-512.png');
const FONT_FILE = 'DejaVuSans-Bold.ttf';
const BANNER_FILE = 'banner.ass';
const SOUND_FILE = 'effect.wav';

export interface FFmpegLike {
  load(config: { coreURL: string; wasmURL: string }): Promise<boolean>;
  writeFile(path: string, data: Uint8Array): Promise<boolean>;
  readFile(path: string): Promise<Uint8Array | string>;
  deleteFile(path: string): Promise<boolean>;
  /** `timeoutMs` makes the engine stop the command itself when it runs too long. */
  exec(args: string[], timeoutMs?: number): Promise<number>;
  /** Stops the worker, and every command still running in it. */
  terminate?(): void;
  on(event: 'progress', callback: (event: { progress: number }) => void): void;
  on(event: 'log', callback: (event: { message: string }) => void): void;
  off?(event: 'progress' | 'log', callback: (...args: never[]) => void): void;
}

let instance: FFmpegLike | null = null;
let loading: Promise<FFmpegLike> | null = null;
/** The 32 MB core is useless if the download silently stalls forever. */
const ENGINE_TIMEOUT_MS = 180_000;
// writeFile transfers (detaches) the typed array it is given, so a downloaded
// file is cached as an ArrayBuffer and a fresh copy is handed over each render.
const fileCache = new Map<string, ArrayBuffer>();

export type LogHandler = (message: string) => void;

export function ffmpegSupported(): boolean {
  return typeof WebAssembly === 'object' && typeof Worker !== 'undefined';
}

/**
 * How long one render may take before the caller is told instead of waiting.
 * A single-threaded wasm encode is several times slower than real time, so the
 * floor is minutes rather than seconds: 90 s, and then 180 s, were both short
 * enough that a working cut on a laptop was abandoned halfway and the uncut
 * recording was handed over instead. Twelve seconds of encode per second of
 * video covers a 720p live cut; the ceiling keeps a wedged engine finite.
 */
export function renderTimeoutMs(durationS: number): number {
  return Math.min(600_000, Math.max(240_000, Math.round(durationS * 12_000)));
}

/** yuv420p needs even dimensions, and x264 refuses odd ones. */
function even(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

/** A blurred background does not need detail: a quarter of the frame is plenty. */
function blurEdge(value: number): number {
  return Math.max(2, even(value / 4));
}

/**
 * The size a clip is rendered at. `maxDimension` shrinks the long edge only.
 * Captions and meme text are drawn at this same size, so nothing is scaled
 * twice and the text keeps its proportions.
 */
export function clipDimensions(
  aspect: AspectChoice,
  maxDimension?: number,
): { width: number; height: number } {
  const base = ASPECTS[aspect];
  const long = Math.max(base.width, base.height);
  if (!maxDimension || long <= maxDimension) {
    return { width: base.width, height: base.height };
  }
  const scale = maxDimension / long;
  return { width: even(base.width * scale), height: even(base.height * scale) };
}

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/**
 * The core is fetched once and kept as blob URLs, so throwing a wedged engine
 * away and loading a new one costs no second 32 MB download.
 */
let coreUrls: Promise<{ coreURL: string; wasmURL: string }> | null = null;

function loadCoreUrls(): Promise<{ coreURL: string; wasmURL: string }> {
  if (!coreUrls) {
    const task = Promise.all([
      toBlobURL(`${CORE_BASE}/ffmpeg-core.js`, 'text/javascript'),
      toBlobURL(`${CORE_BASE}/ffmpeg-core.wasm`, 'application/wasm'),
    ]).then(([coreURL, wasmURL]) => ({ coreURL, wasmURL }));
    coreUrls = task;
    // A failed download must not be remembered, or every later cut fails too.
    task.catch(() => {
      if (coreUrls === task) coreUrls = null;
    });
  }
  return coreUrls;
}

/** Load (once) and return the shared ffmpeg instance. */
export async function loadFFmpeg(onLog?: LogHandler): Promise<FFmpegLike> {
  if (instance) return instance;
  if (loading) return loading;

  const task = (async () => {
    const ffmpeg = new FFmpeg();
    if (onLog) {
      ffmpeg.on('log', ({ message }) => onLog(message));
    }

    const { coreURL, wasmURL } = await loadCoreUrls();

    await ffmpeg.load({ coreURL, wasmURL });
    instance = ffmpeg as unknown as FFmpegLike;
    return instance;
  })();
  loading = withTimeout(
    task,
    ENGINE_TIMEOUT_MS,
    'The video engine did not finish loading (about 32 MB, downloaded once). Check the connection, then cut again.',
  );

  try {
    return await loading;
  } catch (error) {
    loading = null;
    const detail =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : JSON.stringify(error);
    throw new Error(`Could not load the video engine: ${detail || 'unknown error'}`);
  }
}

/**
 * Throw the engine away, with any command still running in it.
 *
 * ffmpeg.wasm cannot cancel one command: an abandoned encode keeps the worker
 * busy, and every later cut then waits behind it until the page is reloaded.
 * That is what made one timed-out cut turn into a run of timed-out cuts.
 */
export function terminateFFmpeg(): void {
  const previous = instance;
  instance = null;
  loading = null;
  if (!previous) return;
  try {
    previous.terminate?.();
  } catch {
    // The worker was already gone.
  }
}

/**
 * One command, limited by the engine itself and by a backstop timer. A command
 * that is stopped leaves a dead worker behind, so the engine is dropped with it.
 */
async function execWithBudget(
  ffmpeg: FFmpegLike,
  args: string[],
  budgetMs: number,
): Promise<number> {
  const message = `The cut did not finish within ${Math.round(budgetMs / 1000)} s. The clip was not rendered.`;
  const startedAt = Date.now();
  let code: number;
  try {
    // The engine stops the command at the budget; the extra 5 s is a backstop
    // for a worker that has stopped answering altogether.
    code = await withTimeout(ffmpeg.exec(args, budgetMs), budgetMs + 5_000, message);
  } catch (error) {
    terminateFFmpeg();
    throw error instanceof Error ? error : new Error(message);
  }
  // A non-zero exit right at the budget is the engine's own timeout, not a
  // broken file: report it as the timeout it is, and free the worker.
  if (code !== 0 && Date.now() - startedAt >= budgetMs - 1_000) {
    terminateFFmpeg();
    throw new Error(message);
  }
  return code;
}

/** Fetch a file once and hand over a fresh copy, because writeFile detaches it. */
async function loadFile(url: string): Promise<Uint8Array | null> {
  let buffer = fileCache.get(url);
  if (!buffer) {
    try {
      const response = await fetch(url);
      if (!response.ok) return null;
      buffer = await response.arrayBuffer();
      fileCache.set(url, buffer);
    } catch {
      return null;
    }
  }
  return new Uint8Array(buffer.slice(0));
}

export interface FFmpegArgsOptions {
  startS: number;
  durationS: number;
  aspect: AspectChoice;
  hasCaptions: boolean;
  /** Draw the top/bottom meme text from `meme.ass`. */
  hasMeme?: boolean;
  input: string;
  output: string;
  /**
   * 'fit' (the default) keeps the whole picture and pads the short side with a
   * blurred copy, so nobody at the edge of a 16:9 capture is cropped out of a
   * 9:16 clip. 'fill' centre-crops instead and loses the edges.
   */
  framing?: 'fit' | 'fill';
  /** Shrink the long edge, so a live cut finishes in a wasm encoder. */
  maxDimension?: number;
  /** Output frame rate. Screen capture can be 60 fps; 30 halves the encode. */
  fps?: number;
  /** A generated effect to mix under the clip's own audio. */
  sound?: {
    file: string;
    /** 0–2; 1 is the effect as generated. */
    volume: number;
    /** Where in the clip it starts. */
    atMs: number;
  } | null;
  /** The site address and logo at the top of the picture (banner.ass). */
  hasBrand?: boolean;
  /** The site logo, drawn at the top-left corner. */
  logo?: { file: string; width?: number; height?: number } | null;
  /** Floating camera picture, drawn under the captions, title, brand and logo. */
  camera?: {
    file: string;
    /** Black/white PNG shape mask for alphamerge (white keeps the camera). */
    mask?: string | null;
    layout: Exclude<CameraLayout, 'off'>;
    /** A camera recording is looped; a photo is held still. */
    isVideo?: boolean;
    /** Seconds to skip into a camera recording (live cuts are synced). */
    startS?: number;
  } | null;
  /** x264 speed preset; live cuts trade a little size for finishing sooner. */
  preset?: 'veryfast' | 'ultrafast';
}

/**
 * Pure argument builder, so the exact command can be unit-tested.
 * `-ss` before `-i` seeks by keyframe and keeps the encode short.
 */
/** The audio half of the effect: [1:a] is always the generated WAV. */
function soundGraph(sound: { volume: number; atMs: number }): string {
  const volume = Math.max(0, Math.min(2, sound.volume)).toFixed(2);
  const delay = Math.max(0, Math.round(sound.atMs));
  // amix halves both tracks, so a fixed 1.9 gain after it keeps the original
  // level intact.
  return `[1:a]volume=${volume},adelay=${delay}|${delay}[fx];[0:a][fx]amix=inputs=2:duration=first:dropout_transition=0,volume=1.9[aout]`;
}

export function buildClipArgs(options: FFmpegArgsOptions): string[] {
  const { width, height } = clipDimensions(options.aspect, options.maxDimension);
  // Fit keeps everyone in the frame: the picture is scaled down until it fits,
  // and the empty space is filled with a blurred copy of the same frame. A fill
  // crop is still available, but it is the one that cuts people at the edges.
  const fit = options.framing !== 'fill';
  const chains = fit
    ? [
        'split=2[bg][fg]',
        `[bg]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},scale=${blurEdge(width)}:${blurEdge(height)},boxblur=10:2,scale=${width}:${height}[bgb]`,
        `[fg]scale=${width}:${height}:force_original_aspect_ratio=decrease[fgs]`,
      ]
    : [
        `scale=${width}:${height}:force_original_aspect_ratio=increase`,
        `crop=${width}:${height}`,
      ];

  const textFilters = [
    options.hasCaptions ? 'subtitles=subs.ass:fontsdir=/' : null,
    // The title sits above the captions, never under them.
    options.hasMeme ? 'subtitles=meme.ass:fontsdir=/' : null,
    // The site banner is last, so it is never covered by a caption.
    options.hasBrand ? `ass=${BANNER_FILE}:fontsdir=/` : null,
  ].filter((filter): filter is string => filter !== null);

  const tail = [
    fit ? '[bgb][fgs]overlay=(W-w)/2:(H-h)/2' : null,
    'setsar=1',
    ...textFilters,
  ].filter((filter): filter is string => filter !== null);

  const args = ['-ss', options.startS.toFixed(3), '-i', options.input];

  // Input order is fixed: sound is always 1 (soundGraph expects [1:a]), then
  // logo, then the floating camera and its shape mask.
  let nextInput = 1;
  if (options.sound) {
    args.push('-i', options.sound.file);
    nextInput += 1;
  }
  const logoInput = options.logo ? nextInput++ : null;
  if (options.logo) args.push('-loop', '1', '-i', options.logo.file);

  const camera = options.camera ?? null;
  const cameraInput = camera ? nextInput++ : null;
  if (camera) {
    if (camera.isVideo) {
      args.push('-stream_loop', '-1');
      if (camera.startS && camera.startS > 0) args.push('-ss', camera.startS.toFixed(3));
    } else {
      // A photo is held still for the whole clip.
      args.push('-loop', '1');
    }
    args.push('-i', camera.file);
  }
  const maskInput = camera?.mask ? nextInput++ : null;
  if (camera?.mask) args.push('-loop', '1', '-i', camera.mask);

  args.push('-t', options.durationS.toFixed(3));

  const logoWidth = Math.max(12, Math.round(options.logo?.width ?? width * 0.048));
  // The address line sits beside the logo, so both use the same margin.
  const logoMargin = Math.round(width * 0.03);
  const logoScale = options.logo?.height
    ? `${logoWidth}:${Math.max(1, Math.round(options.logo.height))}`
    : `${logoWidth}:-2`;

  if (camera && cameraInput !== null) {
    const box = cameraOverlayBox(camera.layout, width, height);
    const graph: string[] = [];
    if (fit) {
      graph.push(
        `[0:v]${chains[0]}`,
        ...chains.slice(1),
        '[bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1[v1]',
      );
    } else {
      graph.push(`[0:v]${chains.join(',')},setsar=1[v1]`);
    }
    graph.push(
      `[${cameraInput}:v]scale=${box.width}:${box.height}:force_original_aspect_ratio=increase,crop=${box.width}:${box.height},format=rgba[camraw]`,
    );
    if (maskInput !== null) {
      graph.push(`[${maskInput}:v]scale=${box.width}:${box.height},format=gray[mask]`);
      graph.push('[camraw][mask]alphamerge[cam]');
    } else {
      graph.push('[camraw]null[cam]');
    }
    // The camera sits under the captions, title, address and logo.
    const text = textFilters.length > 0 ? `,${textFilters.join(',')}` : '';
    graph.push(`[v1][cam]overlay=${box.x}:${box.y}${text}[vbase]`);
    if (options.logo && logoInput !== null) {
      graph.push(`[${logoInput}:v]scale=${logoScale}[lg]`);
      graph.push(`[vbase][lg]overlay=${logoMargin}:${logoMargin}[vout]`);
    } else {
      graph.push('[vbase]null[vout]');
    }
    if (options.sound) graph.push(soundGraph(options.sound));
    args.push('-filter_complex', graph.join(';'), '-map', '[vout]');
    args.push('-map', options.sound ? '[aout]' : '0:a?');
  } else if (options.logo && logoInput !== null) {
    // Keep the existing logo-only graph shape; it is covered by tests.
    const graph = [
      `[0:v]${chains[0]}`,
      ...chains.slice(1),
      `${tail.join(',')}[v1]`,
      // A given box keeps the size the address line was placed against.
      `[${logoInput}:v]scale=${logoScale}[lg]`,
      // Top-left: the address line is drawn right of it.
      `[v1][lg]overlay=${logoMargin}:${logoMargin}[vout]`,
    ];
    if (options.sound) graph.push(soundGraph(options.sound));
    args.push('-filter_complex', graph.join(';'), '-map', '[vout]');
    args.push('-map', options.sound ? '[aout]' : '0:a?');
  } else {
    args.push('-vf', [...chains, tail.join(',')].join(';'));
    if (options.sound) {
      // The effect is a second input; [0:a] is the clip's own track.
      args.push(
        '-filter_complex',
        soundGraph(options.sound),
        '-map',
        '0:v:0',
        '-map',
        '[aout]',
      );
    }
  }
  if (options.fps) args.push('-r', String(Math.max(1, Math.round(options.fps))));

  args.push(
    '-c:v',
    'libx264',
    '-preset',
    options.preset ?? 'veryfast',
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
    '-y',
    options.output,
  );
  return args;
}

export interface RenderRequest {
  file: Blob;
  startMs: number;
  endMs: number;
  aspect: AspectChoice;
  /** Transcript cues overlapping the window; empty means no captions. */
  cues?: Cue[];
  /** Returns the ASS document for the shifted captions, or null. */
  buildCaptions?: (width: number, height: number) => string | null;
  /** Classic top/bottom meme text drawn over the whole clip. */
  meme?: MemeText | null;
  /**
   * The address line and the logo at the top. On by default with the site's own
   * address; `text` and `logo` replace it with the owner's brand, and `false`
   * renders a clean clip.
   */
  brand?: { text?: string; color?: string; logo?: Blob | null } | false;
  /** A generated sound mixed under the clip's audio; 'none' adds nothing. */
  sound?: { effect: SoundEffectId; volume?: number; atMs?: number } | null;
  /** Floating camera picture over the clip, under captions, title, brand and logo. */
  camera?: {
    layout: Exclude<CameraLayout, 'off'>;
    /** A photo (image/*) stays still; a camera video loops. */
    source: Blob;
    /** Seconds to skip into a live camera recording. */
    startS?: number;
  } | null;
  /** Called when captions were requested but could not be burned in. */
  onNotice?: (message: string) => void;
  /** What actually made it into the picture, so the page can say it. */
  onBurned?: (info: BurnedInfo) => void;
  onProgress?: (ratio: number) => void;
  /** What the render is doing, so the UI is never a bare spinner. */
  onStage?: (stage: RenderStage) => void;
  /** Speed preset for this render; live clips use the faster one. */
  preset?: 'veryfast' | 'ultrafast';
  /** 'fit' (default) keeps the whole picture; 'fill' centre-crops. */
  framing?: 'fit' | 'fill';
  /** Shrink the long edge of the output (live clips cap it to keep up). */
  maxDimension?: number;
  /** Cap the output frame rate, which is most of the encode cost of a capture. */
  fps?: number;
  onLog?: LogHandler;
}

export type RenderStage = 'engine' | 'preparing' | 'encoding';
export type { BurnedInfo };

/** The logo's own shape, so the address line starts right of it. */
async function imageShape(file: Blob): Promise<{ width: number; height: number } | null> {
  if (typeof createImageBitmap !== 'function') return null;
  try {
    const bitmap = await createImageBitmap(file);
    const shape = { width: bitmap.width, height: bitmap.height };
    bitmap.close?.();
    return shape;
  } catch {
    return null;
  }
}

/** The useful last words of FFmpeg's log, for the message under a failed clip. */
function failureDetail(logs: string[]): string {
  const lines = logs
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^\[[^\]]+\]\s*/, ''));
  const bad = lines.filter((line) =>
    /error|invalid|failed|unable|cannot|no such|not found|denied|refused|does not contain|unknown|unsupported|unrecognized|no space/i.test(line),
  );
  const pick = (bad.length > 0 ? bad.slice(-2) : lines.slice(-1)).join(' | ');
  return pick.slice(0, 240);
}

/** Cut, crop and optionally burn captions into one clip. Returns an MP4 blob. */
export async function renderClip(request: RenderRequest): Promise<Blob> {
  request.onStage?.('engine');
  const ffmpeg = await loadFFmpeg();
  request.onStage?.('preparing');
  const { width, height } = clipDimensions(request.aspect, request.maxDimension);
  const durationS = Math.max(0.5, (request.endMs - request.startMs) / 1000);
  const stamp = Date.now();
  const input = `input-${stamp}.bin`;
  const output = `clip-${stamp}.mp4`;
  const extraFiles: string[] = [];
  const logs: string[] = [];

  const progress = request.onProgress;
  const onProgress = (event: { progress: number }) => {
    progress?.(Math.max(0, Math.min(1, event.progress)));
  };
  // Kept for every render: when FFmpeg refuses a file, its own last words are
  // the only way to tell a broken recording from a missing font or a bad logo.
  const onLog = (event: { message: string }) => {
    const line = String(event.message ?? '').trim();
    if (!line) return;
    logs.push(line);
    if (logs.length > 120) logs.shift();
    request.onLog?.(line);
  };
  ffmpeg.on('progress', onProgress);
  ffmpeg.on('log', onLog);

  try {
    await ffmpeg.writeFile(input, new Uint8Array(await request.file.arrayBuffer()));

    // Prepare the floating camera picture and its shape mask before the logo
    // so a camera problem can be reported and skipped without losing the cut.
    const cameraRequest = request.camera ?? null;
    let cameraFile: string | null = null;
    let cameraMaskFile: string | null = null;
    let cameraIsVideo = false;
    if (cameraRequest) {
      const box = cameraOverlayBox(cameraRequest.layout, width, height);
      try {
        const type = cameraRequest.source.type || '';
        const isImage = type.startsWith('image/');
        cameraIsVideo = !isImage;
        const ext = isImage
          ? type.includes('png')
            ? 'png'
            : type.includes('webp')
              ? 'webp'
              : 'jpg'
          : type.includes('mp4')
            ? 'mp4'
            : 'webm';
        const fileName = `camera-${stamp}.${ext}`;
        await ffmpeg.writeFile(fileName, new Uint8Array(await cameraRequest.source.arrayBuffer()));
        extraFiles.push(fileName);
        const mask = await makeCameraMask(cameraRequest.layout, box.width, box.height);
        if (mask) {
          const maskName = `camera-mask-${stamp}.png`;
          await ffmpeg.writeFile(maskName, new Uint8Array(await mask.arrayBuffer()));
          extraFiles.push(maskName);
          cameraFile = fileName;
          cameraMaskFile = maskName;
        } else {
          request.onNotice?.(
            'The floating camera shape could not be prepared, so this clip was cut without it.',
          );
        }
      } catch {
        request.onNotice?.(
          'The floating camera could not be prepared, so this clip was cut without it.',
        );
      }
    }

    const ass = request.buildCaptions?.(width, height) ?? null;
    const meme =
      request.meme && !memeIsEmpty(request.meme)
        ? buildMemeAss(request.meme, { width, height, durationMs: durationS * 1000 })
        : null;
    // The address line is placed beside the logo, so the logo's shape is read
    // first. A picture the browser itself cannot read is left out: handed to
    // FFmpeg, a broken image can loop on its decode error for minutes and then
    // fail the whole cut instead of just losing the logo.
    const requestedLogo = request.brand === false ? null : (request.brand?.logo ?? null);
    const logoShape = requestedLogo ? await imageShape(requestedLogo) : null;
    if (requestedLogo && !logoShape) {
      request.onNotice?.(
        'Your own logo could not be read, so this clip was cut without it. Upload the logo again in the brand box to put it back.',
      );
    }
    const brandLogo = requestedLogo && logoShape ? requestedLogo : null;
    const logoBox = brandLogo ? brandLogoBox(width, height, logoShape) : null;
    const banner =
      request.brand === false
        ? null
        : buildBrandAss({
            width,
            height,
            durationMs: durationS * 1000,
            text: request.brand?.text,
            color: request.brand?.color,
            logo: logoBox,
          });

    let hasCaptions = false;
    let hasMeme = false;
    let hasBrand = false;
    let hasLogo = false;

    const needsSans = Boolean(ass || meme);
    // The owner's own logo wins; the site's logo is the fallback.
    const ownLogo =
      request.brand !== false && request.brand?.logo
        ? new Uint8Array(await request.brand.logo.arrayBuffer())
        : null;
    const [sans, orbitron, logo] = await Promise.all([
      needsSans ? loadFile(FONT_URL) : Promise.resolve(null),
      banner ? loadFile(BRAND_FONT_URL) : Promise.resolve(null),
      banner ? (ownLogo ? Promise.resolve(ownLogo) : loadFile(LOGO_URL)) : Promise.resolve(null),
    ]);

    if (ass && sans) {
      await ffmpeg.writeFile('subs.ass', new TextEncoder().encode(ass));
      hasCaptions = true;
    }
    if (meme && sans) {
      await ffmpeg.writeFile('meme.ass', new TextEncoder().encode(meme));
      hasMeme = true;
    }
    if (banner && orbitron) {
      await ffmpeg.writeFile(BANNER_FILE, new TextEncoder().encode(banner));
      await ffmpeg.writeFile(BRAND_FONT_FILE, orbitron);
      hasBrand = true;
      if (logo) {
        await ffmpeg.writeFile(BRAND_LOGO_FILE, logo);
        hasLogo = true;
      }
    }
    // The caption and title passes share one font file.
    if ((hasCaptions || hasMeme) && sans) await ffmpeg.writeFile(FONT_FILE, sans);

    if (needsSans && !sans) {
      const missing = [ass ? 'Captions' : '', meme ? 'The title' : ''].filter(Boolean).join(' and ');
      request.onNotice?.(
        `${missing} skipped for this clip: the caption font did not load. Reload the page and cut again.`,
      );
    }
    if (banner && !orbitron) {
      request.onNotice?.(
        'The site address and logo were left off this clip: the banner font did not load.',
      );
    }

    request.onBurned?.({ captions: hasCaptions, title: hasMeme, brand: hasBrand, logo: hasLogo });

    const effectWav =
      request.sound && request.sound.effect !== 'none' ? soundWav(request.sound.effect) : null;
    if (effectWav) await ffmpeg.writeFile(SOUND_FILE, effectWav);

    let currentInput = input;
    const buildArgs = (withSound: boolean, withOverlays = true, withCamera = true) =>
      buildClipArgs({
        startS: request.startMs / 1000,
        durationS,
        aspect: request.aspect,
        hasCaptions: withOverlays && hasCaptions,
        hasMeme: withOverlays && hasMeme,
        hasBrand: withOverlays && hasBrand,
        logo:
          withOverlays && hasLogo && logoBox
            ? { file: BRAND_LOGO_FILE, width: logoBox.width, height: logoBox.height }
            : null,
        camera:
          withOverlays && withCamera && cameraFile && cameraMaskFile && cameraRequest
            ? {
                file: cameraFile,
                mask: cameraMaskFile,
                layout: cameraRequest.layout,
                isVideo: cameraIsVideo,
                startS: cameraRequest.startS ?? 0,
              }
            : null,
        input: currentInput,
        output,
        preset: request.preset,
        framing: request.framing,
        maxDimension: request.maxDimension,
        fps: request.fps,
        sound:
          withSound && effectWav
            ? {
                file: SOUND_FILE,
                volume: request.sound?.volume ?? 0.8,
                atMs: request.sound?.atMs ?? 0,
              }
            : null,
      });

    const budget = renderTimeoutMs(durationS);
    const run = async (withOverlays: boolean, withCamera = true): Promise<number> => {
      request.onStage?.('encoding');
      let result = await execWithBudget(ffmpeg, buildArgs(true, withOverlays, withCamera), budget);
      if (result !== 0 && effectWav) {
        // A clip without the effect still beats no clip: say so and render again.
        request.onNotice?.(
          'The sound effect could not be mixed into this clip, so it was rendered with its own audio only.',
        );
        result = await execWithBudget(ffmpeg, buildArgs(false, withOverlays, withCamera), budget);
      }
      return result;
    };

    let code = await run(true);

    // A browser recording is a live WebM: its header holds no length and no
    // seek index. Some builds refuse to cut one directly. Copying its packets
    // into a fresh WebM takes seconds and rebuilds both, then the same cut is
    // tried again on the repaired file.
    if (code !== 0) {
      const seen = logs.join('\n');
      const matroska =
        /matroska,\s*webm|Input #0,\s*matroska/i.test(seen) || /webm/i.test(request.file.type);
      if (matroska) {
        const fixedInput = `fixed-${stamp}.webm`;
        extraFiles.push(fixedInput);
        try {
          const fixedCode = await execWithBudget(
            ffmpeg,
            ['-fflags', '+genpts', '-i', currentInput, '-c', 'copy', '-y', fixedInput],
            60_000,
          );
          const fixed = fixedCode === 0 ? await ffmpeg.readFile(fixedInput) : null;
          if (typeof fixed !== 'string' && fixed && fixed.length > 0) {
            currentInput = fixedInput;
            code = await run(true);
          }
        } catch {
          // Keep the original failure: it names the reason below.
        }
      }
    }

    // If only the floating camera layer was refused, keep every other layer
    // and cut again without the camera.
    if (code !== 0 && cameraFile && instance === ffmpeg) {
      const withoutCamera = await run(true, false);
      if (withoutCamera === 0) {
        code = 0;
        request.onNotice?.(
          'The floating camera could not be drawn on this clip, so it was cut without it. Reload the page and cut again to get it back.',
        );
      }
    }

    // If the file was fine and only the text or logo layer was refused, a cut
    // without those layers still gives a usable clip instead of the raw file.
    if (code !== 0 && instance === ffmpeg) {
      const recent = logs.slice(-60).join('\n');
      const overlayProblem =
        /(subs\.ass|meme\.ass|banner\.ass|logo\.png|camera-|Orbitron\.ttf|DejaVuSans-Bold\.ttf|Error while filtering|Error opening filter|Error initializing filter|No such filter|Failed to load font|fontselect|Error while decoding stream #1)/i.test(
          recent,
        );
      if (overlayProblem) {
        const plain = await run(false, false);
        if (plain === 0) {
          code = 0;
          request.onBurned?.({ captions: false, title: false, brand: false, logo: false });
          request.onNotice?.(
            'The captions, title, address or camera overlay could not be drawn on this clip in this browser, so the clip was cut without them. Reload the page and cut again to get them back.',
          );
        } else {
          code = plain;
        }
      }
    }

    if (code !== 0) {
      const detail = failureDetail(logs);
      throw new Error(
        detail
          ? `FFmpeg exited with code ${code}: ${detail}`
          : `FFmpeg exited with code ${code}. The browser may not be able to decode this file.`,
      );
    }

    const data = await ffmpeg.readFile(output);
    if (typeof data === 'string') throw new Error('FFmpeg returned text instead of a video.');
    const bytes = new Uint8Array(data);
    return new Blob([bytes.buffer as ArrayBuffer], { type: 'video/mp4' });
  } finally {
    ffmpeg.off?.('progress', onProgress as (...args: never[]) => void);
    ffmpeg.off?.('log', onLog as (...args: never[]) => void);
    // Only the live engine owns these files: a terminated one took its memory
    // with it, and a fresh one must not have them deleted from under it.
    if (instance === ffmpeg) {
      await Promise.all(
        [input, output, 'subs.ass', 'meme.ass', BANNER_FILE, SOUND_FILE, ...extraFiles].map((file) =>
          Promise.resolve()
            .then(() => ffmpeg.deleteFile(file))
            .catch(() => undefined),
        ),
      );
    }
  }
}
