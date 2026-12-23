import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AppWindow,
  Camera,
  CheckCircle2,
  Download,
  Film,
  Globe,
  Loader2,
  Mic,
  Monitor,
  MonitorPlay,
  Plug,
  Radio,
  RefreshCw,
  Scissors,
  Speech,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState } from '@/components/ui/empty-state';
import {
  ffmpegSupported,
  loadFFmpeg,
  renderClip,
  terminateFFmpeg,
  type RenderStage,
} from '@/lib/autoclip/ffmpeg';
import {
  CAMERA_LAYOUTS,
  CAMERA_LAYOUT_KEY,
  pickCameraRecorderMime,
  type CameraLayout,
} from '@/lib/autoclip/camera-overlay';
import { hookFromCaption, sceneTitleFromCaption } from '@/lib/autoclip/plan';
import { memeBottomReserve } from '@/lib/autoclip/meme';
import { useManualLines } from '@/lib/autoclip/manual-lines';
import { transcribeFile } from '@/lib/autoclip/transcribe';
import { cuesInWindow } from '@/lib/autoclip/transcript';
import { readSubtitleSettings } from '@/lib/autoclip/subtitle-settings';
import { SubtitleUpgradePanel } from '../shared/SubtitleUpgradePanel';
import { assFromTemplate, DEFAULT_TEMPLATE_ID, type TemplateId } from '@/lib/autoclip/templates';
import { languageLabel } from '@/lib/autoclip/language';
import { readBrandPrefs } from '@/lib/autoclip/brand-settings';
import { canTranslate, translateCues } from '@/lib/autoclip/translate';
import { LanguagePicker } from '../shared/LanguagePicker';
import {
  ALL_PLATFORM_MAX_SECONDS,
  ASPECTS,
  MIN_CLIP_SECONDS,
  type AspectChoice,
  type Cue,
} from '@/lib/autoclip/types';
import { clipOffsets, elapsedLabel, segmentBytes, shouldRotate } from '@/lib/live/segment';
import { captionFromCues, clipCues as clipRelativeCues } from '@/lib/live/subtitles';
import { SpikeDetector, type ClipWindow, type LiveMoment } from '@/lib/live/detect';
import {
  DEFAULT_KEYWORDS,
  findSpokenKeyword,
  formatKeywordInput,
  parseKeywordInput,
} from '@/lib/live/keywords';
import { KeywordListener, speechSupported, type SpeechState } from '@/lib/live/speech';
import { startLiveTicker, type LiveTicker } from '@/lib/live/ticker';
import { holdWakeLock, releaseWakeLock } from '@/lib/live/wake-lock';
import {
  deleteStoredClip,
  listStoredClips,
  saveStoredClip,
  storedClipBlob,
} from '@/lib/live/clip-store';
import { autoPublishClip, liveClipMetadata } from '@/lib/publish/auto';
import { putVideoFile } from '@/lib/sources/db';
import { rememberSessionFile } from '@/lib/sources/blob';
import { probeBlob } from '@/lib/sources/probe';
import { useLocalStorage, uid } from '@/lib/storage';
import { downloadUrl } from '@/lib/download';
import { formatClipSize } from '../clips/LiveClipsPanel';
import type { VideoSource } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { RealityNote, SectionHeading } from '../shared/shared';
import { TitleAndPostCard } from '../shared/TitleAndPostCard';

// WebM works in Chrome, Edge, Firefox and Android. The MP4 fallback lets
// iPhone Safari record its own camera.
const MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4',
];

/** What the picker should suggest first; every browser still shows the full list. */
type ScreenSurface = 'screen' | 'browser' | 'window';
type CaptureSurface = ScreenSurface | 'camera';

const SURFACE_LABELS: Record<CaptureSurface, string> = {
  screen: 'entire screen',
  browser: 'browser window',
  window: 'app window',
  camera: 'camera / phone',
};

const DISPLAY_SURFACE: Record<ScreenSurface, 'monitor' | 'browser' | 'window'> = {
  screen: 'monitor',
  browser: 'browser',
  window: 'window',
};

/**
 * The recording is rotated at this age even if the stream never goes quiet.
 * Shorter segments keep the blob handed to the wasm encoder small enough that
 * a laptop does not run out of memory on the first cut.
 */
const MAX_SEGMENT_MS = 90_000;
/** Earliest a quiet stream is rotated, so a moment is never split in two. */
const QUIET_SEGMENT_MS = 45_000;
/** One second of chunks keeps memory bounded and the cut close to the moment. */
const CHUNK_MS = 1_000;
/** A spoken trigger keeps the seconds just before it, where the sentence starts. */
const KEYWORD_LEAD_MS = 20_000;
/** And a few seconds after, so the reaction is inside the clip. */
const KEYWORD_TAIL_MS = 3_000;
/** The same word repeated within this gap cuts once. */
const KEYWORD_COOLDOWN_MS = 10_000;

/** How many clips may wait behind the one being cut. */
const MAX_QUEUE = 3;
/**
 * How long a cut may stand still before the uncut recording is handed over.
 * The render has its own budget; this is the watchdog for a cut that has
 * stopped moving altogether, so a slow but working encode is never taken away
 * from the user. The 32 MB engine download reports no progress for a long time,
 * so that stage gets its own, longer limit.
 */
const CUT_STALL_MS = 90_000;
const CUT_ENGINE_STALL_MS = 210_000;

/**
 * Live cuts render at 720p, 30 fps. A single-threaded wasm encode cannot finish
 * full 1080×1920 in the time a live clip is worth watching for, and every
 * platform re-encodes the file anyway.
 */
const LIVE_CUT_MAX_DIMENSION = 1280;
const LIVE_CUT_FPS = 30;

/** Uncut length of the captured window, for the fallback file. */
function rawSeconds(cut: QueuedCut): number {
  return Math.max(1, Math.round((cut.capturedAtMs - cut.segmentStartMs) / 1000));
}

/** File extension of the raw recording: MP4 on iPhone Safari, WebM elsewhere. */
function rawExt(blob: Blob): string {
  return blob.type.includes('mp4') ? 'mp4' : 'webm';
}

/** What the cut is doing, in words the panel can show next to the timer. */
function stageLabel(stage: RenderStage | null): string {
  if (stage === 'engine') return 'Loading the video engine (32 MB, once)';
  if (stage === 'preparing') return 'Preparing the clip';
  if (stage === 'encoding') return 'Encoding the clip';
  return 'Starting the cut';
}

/** One cut waiting its turn; its bytes are captured when the moment is found. */
interface QueuedCut {
  id: string;
  requestedAt: number;
  reason: 'loud' | 'word' | 'manual';
  /** Window on the wall clock, clamped to what had been recorded. */
  startMs: number;
  endMs: number;
  /** The recording as it stood when the moment was found. */
  raw: Blob;
  segmentStartMs: number;
  /** Face camera recording for the floating overlay, when present. */
  camera: { raw: Blob; startMs: number; layout: Exclude<CameraLayout, 'off'> } | null;
  capturedAtMs: number;
  status: 'queued' | 'cutting';
  progress: number;
  stage: RenderStage | null;
  startedAt: number;
  /** Settled: a clip exists for it, so a late render must not add a second. */
  done: boolean;
}

/** What the panel renders for a queued cut (the bytes stay out of state). */
type PendingCut = Pick<
  QueuedCut,
  'id' | 'requestedAt' | 'reason' | 'startMs' | 'status' | 'progress' | 'stage' | 'startedAt'
>;

const REASON_LABELS: Record<QueuedCut['reason'], string> = {
  loud: 'Loud moment',
  word: 'Trigger word',
  manual: 'Your clip',
};

interface LiveClip {
  id: string;
  title: string;
  /** The words heard inside the clip, used for its title and description. */
  caption?: string;
  /** Timed subtitle lines on the clip's own clock, for later cuts. */
  cues?: Cue[];
  /** Null for a clip restored from storage that has not been opened yet. */
  blob: Blob | null;
  /** Object URL for playback; null until a restored clip is opened. */
  url: string | null;
  createdAt: number;
  seconds: number;
  /** Non-empty when the clip is the uncut recording instead of a render. */
  note: string;
  ext: string;
  /** Bytes, so a restored clip shows its size without loading the file. */
  size: number;
  /** Saved in this browser's storage, so it outlives the recording session. */
  stored: boolean;
}

interface LiveClipperProps {
  onAddSource: (source: VideoSource) => void;
}

function clipFileName(clip: LiveClip): string {
  return `${clip.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.${clip.ext}`;
}

/** Bytes for a clip: the one in memory, or the copy this browser stored. */
async function clipBlob(clip: LiveClip): Promise<Blob | null> {
  if (clip.blob) return clip.blob;
  return await storedClipBlob(clip.id);
}

export function LiveClipper({ onAddSource }: LiveClipperProps) {
  const [status, setStatus] = useState<'idle' | 'starting' | 'live'>('idle');
  const [error, setError] = useState('');
  const [audioWarning, setAudioWarning] = useState('');
  const [mode, setMode] = useState<'auto' | 'manual'>('auto');
  const [clipSeconds, setClipSeconds] = useState(30);
  const [aspect, setAspect] = useLocalStorage<AspectChoice>('tgos.live.aspect.v1', 'vertical');
  const [surface, setSurface] = useState<CaptureSurface | null>(null);
  const [cameraFacing, setCameraFacing] = useLocalStorage<'user' | 'environment'>(
    'tgos.live.camera-facing.v1',
    'user',
  );
  const [audioSource, setAudioSource] = useState<'screen' | 'camera' | 'mic' | 'both' | null>(null);
  const previewRef = useRef<HTMLVideoElement | null>(null);
  const [micBusy, setMicBusy] = useState(false);
  const [level, setLevel] = useState(0);
  const [peakDb, setPeakDb] = useState(-100);
  const [elapsed, setElapsed] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [moments, setMoments] = useState<LiveMoment[]>([]);
  const [clips, setClips] = useState<LiveClip[]>([]);
  const [pending, setPending] = useState<PendingCut[]>([]);
  const [workingFor, setWorkingFor] = useState(0);
  const [keywordText, setKeywordText] = useLocalStorage(
    'tgos.live.keywords.v1',
    formatKeywordInput(DEFAULT_KEYWORDS),
  );
  const [speechLang, setSpeechLang] = useLocalStorage('tgos.live.speech-lang.v1', 'en-US');
  // Translated captions for live clips, burned under the spoken line.
  const [translateLive, setTranslateLive] = useLocalStorage('tgos.live.translate.v1', false);
  const [liveTargetLang, setLiveTargetLang] = useLocalStorage('tgos.live.translate-to.v1', 'es-ES');
  const [liveTranslateNote, setLiveTranslateNote] = useState('');
  const [spokenOn, setSpokenOn] = useState(true);
  const [speechState, setSpeechState] = useState<SpeechState>('idle');
  const [subtitleNote, setSubtitleNote] = useState('');
  const [heard, setHeard] = useState('');
  const [keywordHits, setKeywordHits] = useState<{ at: number; keyword: string }[]>([]);
  // Subtitles are burned from the words the microphone heard, not from a guess.
  const [captionsOn, setCaptionsOn] = useLocalStorage('tgos.live.captions.v1', true);
  const [cameraLayout, setCameraLayout] = useLocalStorage<CameraLayout>(CAMERA_LAYOUT_KEY, 'off');
  const cameraLayoutRef = useRef<CameraLayout>(cameraLayout);
  const [faceCameraOn, setFaceCameraOn] = useState(false);
  const [faceBusy, setFaceBusy] = useState(false);
  const [faceNote, setFaceNote] = useState('');
  // The same two optional text boxes as AutoClip step 5. Empty boxes keep the
  // automatic title and add no bottom line.
  const {
    top: memeTop,
    bottom: memeBottom,
    setTop: setMemeTop,
    setBottom: setMemeBottom,
    clear: clearMeme,
  } = useManualLines();
  const [templateId] = useLocalStorage<TemplateId>('tgos.autoclip.template.v1', DEFAULT_TEMPLATE_ID);
  const [accent] = useLocalStorage('tgos.autoclip.accent.v1', '#7c3aed');
  // The 32 MB engine is fetched while the stream is watched, not inside the cut.
  const [engine, setEngine] = useState<'unknown' | 'loading' | 'ready' | 'failed'>('unknown');
  const [engineError, setEngineError] = useState('');
  const keywords = useMemo(() => parseKeywordInput(keywordText), [keywordText]);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const optionsRef = useRef<MediaRecorderOptions | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const faceStreamRef = useRef<MediaStream | null>(null);
  const facePreviewRef = useRef<HTMLVideoElement | null>(null);
  const faceRecorderRef = useRef<MediaRecorder | null>(null);
  const faceOptionsRef = useRef<MediaRecorderOptions | null>(null);
  const faceChunksRef = useRef<Blob[]>([]);
  const faceSegmentStartRef = useRef(0);
  const faceRotatingRef = useRef(false);
  /** True while one recorder is stopping, so a second rotation cannot start two. */
  const rotatingRef = useRef(false);
  const segmentStartRef = useRef(0);
  const startedAtRef = useRef(0);
  const lastLoudAtRef = useRef(0);
  const tickerRef = useRef<LiveTicker | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  /** Mixes shared audio with the microphone when both are recorded. */
  const mixContextRef = useRef<AudioContext | null>(null);
  /** Source tracks held only by the mix; stopped with the capture. */
  const extraAudioTracksRef = useRef<MediaStreamTrack[]>([]);
  const detectorRef = useRef(new SpikeDetector());
  const queueRef = useRef<QueuedCut[]>([]);
  const drainingRef = useRef(false);
  const modeRef = useRef(mode);
  const clipSecondsRef = useRef(clipSeconds);
  const aspectRef = useRef(aspect);
  const clipsRef = useRef<LiveClip[]>([]);
  const keywordsRef = useRef<string[]>(keywords);
  const speechLangRef = useRef(speechLang);
  const listenerRef = useRef<KeywordListener | null>(null);
  const lastKeywordAtRef = useRef(0);
  const engineRef = useRef<'unknown' | 'loading' | 'ready' | 'failed'>('unknown');
  /** Every line the microphone recognised, with the time it arrived. */
  const speechLogRef = useRef<{ atMs: number; text: string }[]>([]);
  const captionsOnRef = useRef(captionsOn);
  const manualMemeRef = useRef({ top: memeTop.trim(), bottom: memeBottom.trim() });
  const templateIdRef = useRef(templateId);
  const accentRef = useRef(accent);
  // Read inside a cut, where the newest values arrive through a ref.
  const liveTranslateRef = useRef({ on: translateLive, to: liveTargetLang, from: speechLang });
  useEffect(() => {
    liveTranslateRef.current = { on: translateLive, to: liveTargetLang, from: speechLang };
  }, [translateLive, liveTargetLang, speechLang]);

  useEffect(() => {
    keywordsRef.current = keywords;
  }, [keywords]);
  useEffect(() => {
    speechLangRef.current = speechLang;
  }, [speechLang]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  useEffect(() => {
    cameraLayoutRef.current = cameraLayout;
  }, [cameraLayout]);
  useEffect(() => {
    clipSecondsRef.current = clipSeconds;
  }, [clipSeconds]);
  useEffect(() => {
    aspectRef.current = aspect;
  }, [aspect]);
  useEffect(() => {
    clipsRef.current = clips;
  }, [clips]);
  useEffect(() => {
    captionsOnRef.current = captionsOn;
  }, [captionsOn]);
  useEffect(() => {
    manualMemeRef.current = { top: memeTop.trim(), bottom: memeBottom.trim() };
  }, [memeTop, memeBottom]);
  useEffect(() => {
    templateIdRef.current = templateId;
  }, [templateId]);
  useEffect(() => {
    accentRef.current = accent;
  }, [accent]);

  /** Fetch the encoder before it is needed, and say so when it cannot load. */
  const warmEngine = useCallback(() => {
    if (engineRef.current === 'ready' || engineRef.current === 'loading') return;
    if (!ffmpegSupported()) {
      engineRef.current = 'failed';
      setEngine('failed');
      setEngineError(
        'This browser cannot run WebAssembly workers, so a clip stays the uncut recording.',
      );
      return;
    }
    engineRef.current = 'loading';
    setEngine('loading');
    setEngineError('');
    void loadFFmpeg()
      .then(() => {
        engineRef.current = 'ready';
        setEngine('ready');
      })
      .catch((caught: unknown) => {
        engineRef.current = 'failed';
        setEngine('failed');
        setEngineError(
          caught instanceof Error && caught.message
            ? caught.message
            : 'The video engine could not load.',
        );
      });
  }, []);

  useEffect(() => {
    warmEngine();
  }, [warmEngine]);

  // Clips cut before a reload are still on this device; show them again.
  useEffect(() => {
    const saved = listStoredClips();
    if (saved.length === 0) return;
    setClips((previous) => {
      const known = new Set(previous.map((clip) => clip.id));
      const restored: LiveClip[] = saved
        .filter((meta) => !known.has(meta.id))
        .map((meta) => ({ ...meta, blob: null, url: null, stored: true }));
      if (restored.length === 0) return previous;
      return [...previous, ...restored].slice(0, 12);
    });
  }, []);

  const activeCut = pending.find((item) => item.status === 'cutting') ?? null;

  useEffect(() => {
    if (!activeCut) {
      setWorkingFor(0);
      return;
    }
    const startedAt = activeCut.startedAt;
    setWorkingFor(Math.round((Date.now() - startedAt) / 1000));
    const timer = window.setInterval(() => {
      setWorkingFor(Math.round((Date.now() - startedAt) / 1000));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [activeCut?.id, activeCut?.startedAt]);

  const beginSegment = useCallback(() => {
    const stream = streamRef.current;
    const options = optionsRef.current;
    if (!stream || !options) return;
    rotatingRef.current = false;
    const parts: Blob[] = [];
    chunksRef.current = parts;
    segmentStartRef.current = Date.now();
    const recorder = new MediaRecorder(stream, options);
    recorder.ondataavailable = (event) => {
      if (!event.data.size) return;
      // A stopped recorder can deliver one last chunk after the next segment
      // has begun. That chunk belongs to the old file and must never land in
      // the new one, or the WebM has two headers and FFmpeg fails to read it.
      if (chunksRef.current !== parts) return;
      parts.push(event.data);
      setBuffered(segmentBytes(parts));
      // The recorder keeps delivering chunks in a background tab, where page
      // timers are clamped. This is the heartbeat that survives it.
      tickerRef.current?.nudge();
    };
    recorder.onerror = () => {
      setError('The recorder stopped. Press Start again to keep clipping.');
    };
    recorder.start(CHUNK_MS);
    recorderRef.current = recorder;
  }, []);

  /** Start one face-camera recording segment, aligned with the main buffer. */
  const startFaceSegment = useCallback(() => {
    const stream = faceStreamRef.current;
    const options = faceOptionsRef.current;
    if (!stream || !options) return;
    faceRotatingRef.current = false;
    const parts: Blob[] = [];
    faceChunksRef.current = parts;
    faceSegmentStartRef.current = Date.now();
    const recorder = new MediaRecorder(stream, options);
    recorder.ondataavailable = (event) => {
      if (!event.data.size) return;
      if (faceChunksRef.current !== parts) return;
      parts.push(event.data);
    };
    recorder.onerror = () => {
      setFaceNote('The face camera recording stopped. Add the face camera again to keep the overlay.');
    };
    recorder.start(CHUNK_MS);
    faceRecorderRef.current = recorder;
  }, []);

  const rotateFaceSegment = useCallback(() => {
    if (!faceStreamRef.current || !faceRecorderRef.current) return;
    if (faceRotatingRef.current) return;
    const recorder = faceRecorderRef.current;
    if (recorder.state === 'inactive') {
      startFaceSegment();
      return;
    }
    faceRotatingRef.current = true;
    recorder.onstop = () => {
      recorder.onstop = null;
      if (faceStreamRef.current) startFaceSegment();
    };
    try {
      recorder.stop();
    } catch {
      startFaceSegment();
    }
  }, [startFaceSegment]);

  const stopFaceCamera = useCallback(() => {
    faceRotatingRef.current = false;
    const recorder = faceRecorderRef.current;
    faceRecorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      try {
        recorder.stop();
      } catch {
        // already stopped
      }
    }
    faceStreamRef.current?.getTracks().forEach((track) => track.stop());
    faceStreamRef.current = null;
    faceChunksRef.current = [];
    setFaceCameraOn(false);
  }, []);

  const rotateSegment = useCallback(() => {
    if (rotatingRef.current) return;
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === 'inactive') {
      beginSegment();
      return;
    }
    rotatingRef.current = true;
    // Rotate the face camera at the same time so its recording stays aligned.
    rotateFaceSegment();
    recorder.onstop = () => {
      recorder.onstop = null;
      beginSegment();
    };
    try {
      recorder.stop();
    } catch {
      beginSegment();
    }
  }, [beginSegment, rotateFaceSegment]);

  const syncPending = useCallback(() => {
    setPending(
      queueRef.current.map((item) => ({
        id: item.id,
        requestedAt: item.requestedAt,
        reason: item.reason,
        startMs: item.startMs,
        status: item.status,
        progress: item.progress,
        stage: item.stage,
        startedAt: item.startedAt,
      })),
    );
  }, []);

  /** The words heard inside a window, in the order they were said. */
  const spokenLines = useCallback((startMs: number, endMs: number) => {
    return speechLogRef.current
      .filter((line) => line.atMs >= startMs - 1_500 && line.atMs <= endMs + 500)
      .map((line) => line.text.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
  }, []);

  /**
   * Subtitle cues for one clip. Chrome gives no word timings, so a line starts
   * before the moment it arrived: the estimate is the time it takes to say it,
   * clamped to the window. It only ever shows words the microphone heard.
   */
  const spokenCues = useCallback((startMs: number, endMs: number): Cue[] => {
    return speechLogRef.current
      .filter((line) => line.atMs >= startMs - 1_500 && line.atMs <= endMs + 500)
      .map((line) => {
        const text = line.text.replace(/\s+/g, ' ').trim().slice(0, 90);
        const spoken = (text.split(' ').length / 2.5) * 1_000;
        const end = Math.min(endMs, line.atMs + 500);
        const start = Math.max(startMs, line.atMs - Math.max(1_500, Math.min(6_000, spoken)));
        return { startMs: start, endMs: Math.max(start + 800, end), text };
      })
      .filter((cue) => cue.text && cue.endMs > cue.startMs)
      .sort((left, right) => left.startMs - right.startMs);
  }, []);

  /** Turns a finished — or a given-up — cut into a clip in the list and on disk. */
  const finishCut = useCallback(
    async (
      cut: QueuedCut,
      blob: Blob,
      ext: string,
      seconds: number,
      note: string,
      cues: Cue[] = [],
    ) => {
      if (cut.done) return;
      cut.done = true;
      const url = URL.createObjectURL(blob);
      const createdAt = Date.now();
      const spokenWords = spokenLines(cut.startMs, Math.min(cut.endMs, cut.capturedAtMs)).join(' ').trim();
      const words = (captionFromCues(cues) || spokenWords).trim();
      const caption = words.slice(0, 400);
      // The title names the scene from what was said; the clock is the fallback.
      const spokenTitle = caption ? sceneTitleFromCaption(caption, cut.startMs) : '';
      const clip: LiveClip = {
        id: uid(),
        title: spokenTitle || `Live clip ${new Date(createdAt).toLocaleTimeString()}`,
        caption,
        blob,
        url,
        createdAt,
        seconds,
        note,
        ext,
        size: blob.size,
        stored: false,
        ...(cues.length > 0 ? { cues } : {}),
      };
      setClips((previous) => [clip, ...previous].slice(0, 12));
      const meta = {
        id: clip.id,
        title: clip.title,
        caption: clip.caption,
        createdAt,
        seconds,
        ext,
        note,
        size: clip.size,
        ...(cues.length > 0 ? { cues } : {}),
      };
      // Keep it on the device straight away: the clip has to still be there
      // after Stop, a reload or a visit to another tab.
      const saved = await saveStoredClip(meta, blob);
      if (saved) {
        setClips((previous) =>
          previous.map((item) => (item.id === clip.id ? { ...item, stored: true } : item)),
        );
      }
      toast.success(
        note
          ? 'Saved the recording — see the note on the clip.'
          : saved
            ? 'Live clip ready — saved in this browser.'
            : 'Live clip ready — this browser would not store it, so download it now.',
      );
      // The Publish tab's auto-send runs from here; it does nothing when off.
      // It spaces the posts, so a busy stream never sends a burst.
      void autoPublishClip(meta, blob)
        .then((outcome) => {
          if (outcome.kind === 'off') return;
          if (outcome.kind === 'blocked') {
            toast.error(outcome.message);
            return;
          }
          if (outcome.kind === 'scheduled') {
            toast.success(outcome.message);
            return;
          }
          if (outcome.kind === 'held') {
            toast.info(outcome.message);
            return;
          }
          const failed = outcome.results.filter((result) => !result.ok);
          if (failed.length > 0) toast.error(`Auto-send failed: ${failed[0].message}`);
          else toast.success(`Sent to ${outcome.results.map((result) => result.platform).join(', ')}.`);
        })
        .catch(() => undefined);
    },
    [spokenLines],
  );

  /** Cuts one queued clip; everything it needs was captured when it was found. */
  const runCut = useCallback(
    async (cut: QueuedCut) => {
      const patch = (values: Partial<QueuedCut>) => {
        if (cut.done) return;
        Object.assign(cut, values);
        syncPending();
      };
      setSubtitleNote('');
      const windowEnd = Math.min(cut.endMs, cut.capturedAtMs);
      const offsets = clipOffsets(
        cut.segmentStartMs,
        { startMs: cut.startMs, endMs: windowEnd },
        clipSecondsRef.current * 1000,
      );
      const wanted = Math.max(1, Math.round((offsets.endMs - offsets.startMs) / 1000));
      // Cues are in the recording's own time, like every other render input.
      let baseCues: Cue[] =
        captionsOnRef.current
          ? spokenCues(cut.startMs, windowEnd).map((cue) => ({
              ...cue,
              startMs: cue.startMs - cut.segmentStartMs,
              endMs: cue.endMs - cut.segmentStartMs,
            }))
          : [];

      // Opera and Firefox often have no live word hearing. When live captions
      // are empty, read the clip's own sound with the speech model, so clips
      // still get real subtitles.
      if (captionsOnRef.current && baseCues.length === 0) {
        setSubtitleNote('Writing subtitles from the sound…');
        patch({ stage: 'preparing', progress: 0.001 });
        let beat = 0;
        const heartbeat = window.setInterval(() => {
          beat = (beat + 1) % 2;
          patch({ progress: beat === 0 ? 0.001 : 0.002 });
        }, 8_000);
        try {
          const subtitleSettings = readSubtitleSettings();
          const heard = await transcribeFile(cut.raw, {
            language: speechLangRef.current,
            model: subtitleSettings.model,
            clean: subtitleSettings.clean,
            fixes: subtitleSettings.fixes,
            onNote: (message) => {
              setSubtitleNote(message);
              beat = (beat + 1) % 2;
              patch({ progress: beat === 0 ? 0.001 : 0.002 });
            },
          });
          baseCues = cuesInWindow(heard.cues, offsets.startMs, offsets.endMs);
          setSubtitleNote(
            baseCues.length > 0
              ? `Subtitles ready: ${baseCues.length} line${baseCues.length === 1 ? '' : 's'}.`
              : 'No words were found in this clip, so it has no subtitles.',
          );
        } catch (error) {
          setSubtitleNote(
            error instanceof Error && error.message
              ? error.message
              : 'Subtitles could not be made for this clip.',
          );
        } finally {
          window.clearInterval(heartbeat);
          patch({ progress: 0 });
        }
      }

      // The same words, with the user's second language under them.
      let liveCues = baseCues;
      const translation = liveTranslateRef.current;
      if (translation.on && baseCues.length > 0) {
        try {
          liveCues = await translateCues(
            baseCues,
            translation.from,
            translation.to,
            { onNote: setLiveTranslateNote },
          );
          const filled = liveCues.filter((cue) => cue.translation).length;
          setLiveTranslateNote(
            filled === liveCues.length
              ? `Translated ${filled} caption line${filled === 1 ? '' : 's'} into ${languageLabel(translation.to)}.`
              : `Translated ${filled} of ${liveCues.length} caption lines. The rest stay in the spoken language.`,
          );
        } catch (error) {
          const message = error instanceof Error ? error.message : 'The translation failed.';
          setLiveTranslateNote(message);
        }
      }

      if (!ffmpegSupported()) {
        await finishCut(
          cut,
          cut.raw,
          rawExt(cut.raw),
          rawSeconds(cut),
          'This browser cannot crop video, so this is the uncut recording.',
        );
        return;
      }

      try {
        const hook = hookFromCaption(liveCues.map((cue) => cue.text).join(' '));
        const manualMeme = manualMemeRef.current;
        // A live clip carries the owner's own address and logo too.
        const brand = await readBrandPrefs();
        let burnedCaptions = false;
        let captionNotice = '';
        const blob = await renderClip({
          file: cut.raw,
          startMs: offsets.startMs,
          endMs: offsets.endMs,
          aspect: aspectRef.current,
          // 720p at 30 fps keeps a live cut inside a wasm encode's budget.
          maxDimension: LIVE_CUT_MAX_DIMENSION,
          fps: LIVE_CUT_FPS,
          // The first words heard become the clip's title at the top. A line
          // the user typed takes the top instead, and their bottom line is added.
          meme:
            manualMeme.top || hook || manualMeme.bottom
              ? { top: manualMeme.top || hook, bottom: manualMeme.bottom }
              : null,
          brand,
          camera: cut.camera
            ? {
                layout: cut.camera.layout,
                source: cut.camera.raw,
                startS: Math.max(0, (cut.startMs - cut.camera.startMs) / 1000),
              }
            : null,
          sound: null,
          cues: liveCues,
          buildCaptions:
            liveCues.length > 0
              ? (width, height) =>
                  assFromTemplate(liveCues, {
                    width,
                    height,
                    clipStartMs: offsets.startMs,
                    templateId: templateIdRef.current,
                    accent: accentRef.current,
                    reservedBottom: memeBottomReserve(manualMeme, width, height),
                  })
              : undefined,
          onBurned: (info) => {
            burnedCaptions = info.captions;
          },
          onNotice: (message) => {
            captionNotice = message;
            setSubtitleNote(message);
          },
          onProgress: (ratio) => patch({ progress: ratio }),
          onStage: (next) => patch({ stage: next }),
          // A live cut has to land while the moment is still fresh.
          preset: 'ultrafast',
        });
        // The deadline may already have handed over the uncut file.
        if (cut.done) return;
        // Store subtitle lines only when the render says they are in the file.
        const savedCues = burnedCaptions
          ? clipRelativeCues(liveCues, offsets.startMs, offsets.endMs)
          : [];
        await finishCut(cut, blob, 'mp4', wanted, '', savedCues);
        if (captionsOnRef.current) {
          if (liveCues.length > 0 && !burnedCaptions) {
            setSubtitleNote('Captions were skipped, so this clip has no subtitles.');
            toast.error(
              `Subtitles were skipped: the caption layer did not draw, so this clip has no subtitles.${captionNotice ? ` ${captionNotice}` : ''}`,
            );
          } else if (savedCues.length === 0) {
            toast.info('This clip has no subtitles: no words were found in its sound.');
          }
        }
      } catch (caught) {
        if (cut.done) return;
        const reason = caught instanceof Error && caught.message ? ` (${caught.message})` : '';
        await finishCut(
          cut,
          cut.raw,
          rawExt(cut.raw),
          rawSeconds(cut),
          `The crop failed${reason}. This is the uncut recording.`,
        );
      }
    },
    [finishCut, spokenCues, syncPending],
  );

  /** The user does not want to wait: hand over the recording that was captured. */
  const releaseCut = useCallback(
    (id: string) => {
      const cut = queueRef.current.find((item) => item.id === id);
      if (!cut || cut.status !== 'cutting' || cut.done) return;
      const handed = finishCut(
        cut,
        cut.raw,
        rawExt(cut.raw),
        rawSeconds(cut),
        'You asked for it straight away, so this is the uncut recording — the crop was skipped.',
      );
      // The cut this replaced must not keep the engine busy for the next one.
      terminateFFmpeg();
      engineRef.current = 'unknown';
      setEngine('unknown');
      warmEngine();
      void handed;
    },
    [finishCut, warmEngine],
  );

  /**
   * One clip at a time, oldest first. A cut that keeps reporting progress is
   * never taken away from the user — only one that has stopped moving is handed
   * over as the uncut recording. A fixed deadline used to fire in the middle of
   * a slow but working cut, and a wedged engine used to block every later cut.
   */
  const drainQueue = useCallback(async () => {
    if (drainingRef.current) return;
    drainingRef.current = true;
    try {
      while (queueRef.current.length > 0) {
        const cut = queueRef.current[0];
        cut.status = 'cutting';
        cut.startedAt = Date.now();
        cut.progress = 0;
        cut.stage = null;
        syncPending();
        let timer: number | undefined;
        const stalled = new Promise<'stalled'>((resolve) => {
          let seen = '';
          let movedAt = Date.now();
          timer = window.setInterval(() => {
            const next = `${cut.stage ?? 'start'}:${cut.progress.toFixed(3)}`;
            if (next !== seen) {
              seen = next;
              movedAt = Date.now();
              return;
            }
            const limit = cut.stage === 'engine' ? CUT_ENGINE_STALL_MS : CUT_STALL_MS;
            if (Date.now() - movedAt >= limit) resolve('stalled');
          }, 2_000);
        });
        try {
          await Promise.race([runCut(cut).then(() => 'done' as const), stalled]);
        } catch {
          // runCut reports its own failures.
        }
        if (timer !== undefined) window.clearInterval(timer);
        if (!cut.done) {
          const limit = cut.stage === 'engine' ? CUT_ENGINE_STALL_MS : CUT_STALL_MS;
          const handed = finishCut(
            cut,
            cut.raw,
            rawExt(cut.raw),
            rawSeconds(cut),
            `The cut stopped moving for ${Math.round(limit / 1_000)} s, so this is the uncut recording. Press Clip again for the cropped version — the engine reloads on this device first.`,
          );
          // The abandoned command is still inside the worker: drop it, or the
          // next clip waits behind it and times out too.
          terminateFFmpeg();
          engineRef.current = 'unknown';
          setEngine('unknown');
          warmEngine();
          await handed;
        }
        queueRef.current.shift();
        syncPending();
      }
    } finally {
      drainingRef.current = false;
    }
  }, [finishCut, runCut, syncPending, warmEngine]);

  /**
   * A moment is shown (and its bytes are kept) the instant it is found, then cut
   * when the one in front of it finishes. Nothing is skipped because the encoder
   * is busy.
   */
  const enqueueCut = useCallback(
    (window: ClipWindow, reason: QueuedCut['reason']) => {
      if (chunksRef.current.length === 0) {
        setError('Nothing is buffered yet — give the capture another second and try again.');
        return;
      }
      if (queueRef.current.length >= MAX_QUEUE) {
        toast.error(
          `${MAX_QUEUE} clips are already waiting. This moment stays in the list — press Clip on it when the queue clears.`,
        );
        return;
      }
      const capturedAtMs = Date.now();
      // A clip cut from the first seconds of a stream would be shorter than
      // Instagram and Facebook take, so it is not made at all.
      const recordedMs = capturedAtMs - segmentStartRef.current;
      if (recordedMs < MIN_CLIP_SECONDS * 1_000) {
        const have = recordedMs / 1_000;
        const label =
          have < 1 ? 'Less than a second' : `${Math.round(have)} second${Math.round(have) === 1 ? '' : 's'}`;
        setError(
          `${label} of the stream is recorded so far. A clip needs ${MIN_CLIP_SECONDS} seconds, so wait a moment and press Clip again.`,
        );
        return;
      }
      const rawType = optionsRef.current?.mimeType || chunksRef.current[0]?.type || 'video/webm';
      const layout = cameraLayoutRef.current;
      const faceParts = faceChunksRef.current;
      let camera: QueuedCut['camera'] = null;
      if (layout !== 'off' && faceStreamRef.current && faceParts.length > 0) {
        const faceType = faceOptionsRef.current?.mimeType || faceParts[0]?.type || 'video/webm';
        camera = {
          raw: new Blob(faceParts, { type: faceType }),
          startMs: faceSegmentStartRef.current,
          layout,
        };
      }
      queueRef.current.push({
        id: uid(),
        requestedAt: capturedAtMs,
        reason,
        startMs: window.startMs,
        endMs: window.endMs,
        raw: new Blob(chunksRef.current, { type: rawType }),
        segmentStartMs: segmentStartRef.current,
        camera,
        capturedAtMs,
        status: 'queued',
        progress: 0,
        stage: null,
        startedAt: 0,
        done: false,
      });
      setError('');
      syncPending();
      void drainQueue();
    },
    [drainQueue, syncPending],
  );

  const handleMoment = useCallback(
    (moment: LiveMoment) => {
      setMoments((previous) => [moment, ...previous].slice(0, 6));
      if (modeRef.current === 'auto') enqueueCut(moment, 'loud');
    },
    [enqueueCut],
  );

  /** A word was heard: cut around it, in either mode, at most every 10 s. */
  const triggerKeyword = useCallback(
    (keyword: string) => {
      const now = Date.now();
      if (now - lastKeywordAtRef.current < KEYWORD_COOLDOWN_MS) return;
      lastKeywordAtRef.current = now;
      setKeywordHits((previous) => [{ at: now, keyword }, ...previous].slice(0, 5));
      toast.success(`Heard “${keyword}” — cutting the clip.`);
      enqueueCut({ startMs: now - KEYWORD_LEAD_MS, endMs: now + KEYWORD_TAIL_MS }, 'word');
    },
    [enqueueCut],
  );

  useEffect(() => {
    if (status !== 'live' || !spokenOn) {
      setSpeechState((current) => (current === 'blocked' ? current : 'idle'));
      return;
    }
    if (!speechSupported()) {
      setSpeechState('unsupported');
      return;
    }
    const listener = new KeywordListener({
      lang: speechLangRef.current,
      onTranscript: (text) => {
        setHeard(text.slice(-80));
        // Keep the words with the moment they arrived: a clip takes its title,
        // its description and its subtitles from these lines alone.
        const log = speechLogRef.current;
        log.push({ atMs: Date.now(), text });
        if (log.length > 500) log.splice(0, log.length - 500);
        const keyword = findSpokenKeyword(text, keywordsRef.current);
        if (keyword) triggerKeyword(keyword);
      },
      onState: setSpeechState,
    });
    listenerRef.current = listener;
    listener.start();
    return () => {
      listener.stop();
      listenerRef.current = null;
    };
  }, [status, spokenOn, triggerKeyword]);

  useEffect(() => {
    listenerRef.current?.setLang(speechLang);
  }, [speechLang]);

  const stopCapture = useCallback(() => {
    tickerRef.current?.stop();
    tickerRef.current = null;
    releaseWakeLock();
    rotatingRef.current = false;
    startedAtRef.current = 0;
    const recorder = recorderRef.current;
    recorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      try {
        recorder.stop();
      } catch {
        // already stopped
      }
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    extraAudioTracksRef.current.forEach((track) => track.stop());
    extraAudioTracksRef.current = [];
    const mix = mixContextRef.current;
    mixContextRef.current = null;
    if (mix) void mix.close().catch(() => undefined);
    const context = audioContextRef.current;
    audioContextRef.current = null;
    analyserRef.current = null;
    if (context) void context.close().catch(() => undefined);
    detectorRef.current.reset();
    chunksRef.current = [];
    stopFaceCamera();
    setFaceNote('');
    setStatus('idle');
    setSurface(null);
    setAudioSource(null);
    setLevel(0);
    setPeakDb(-100);
    setElapsed(0);
    setBuffered(0);
  }, [stopFaceCamera]);

  /** (Re)build the loudness analyser for a stream; false when it has no audio. */
  const wireAnalyser = useCallback((stream: MediaStream): boolean => {
    const previous = audioContextRef.current;
    audioContextRef.current = null;
    analyserRef.current = null;
    if (previous) void previous.close().catch(() => undefined);
    if (stream.getAudioTracks().length === 0) return false;
    try {
      const context = new AudioContext();
      void context.resume().catch(() => undefined);
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      context.createMediaStreamSource(stream).connect(analyser);
      audioContextRef.current = context;
      analyserRef.current = analyser;
      return true;
    } catch {
      return false;
    }
  }, []);

  const startCapture = useCallback(
    async (surfaceChoice: CaptureSurface) => {
    setError('');
    setAudioWarning('');
    const isCamera = surfaceChoice === 'camera';
    if (isCamera && faceStreamRef.current) stopFaceCamera();
    if (isCamera) {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setError(
          'This browser cannot open a camera. Use a current browser and allow camera access, or capture a screen on a computer.',
        );
        return;
      }
    } else if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
      setError(
        'This browser cannot capture a screen. Chrome, Edge or Firefox on a computer can — use Camera / phone on a phone instead.',
      );
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setError('This browser has no video recorder (MediaRecorder), so live clipping cannot run here.');
      return;
    }

    setStatus('starting');
    warmEngine();
    try {
      let stream: MediaStream;
      if (isCamera) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              frameRate: { ideal: 30 },
              facingMode: { ideal: cameraFacing },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          });
        } catch (first) {
          // A computer may have a camera but no microphone. Keep the video.
          if (
            first instanceof Error &&
            (first.name === 'NotFoundError' ||
              first.name === 'NotReadableError' ||
              first.name === 'OverconstrainedError')
          ) {
            stream = await navigator.mediaDevices.getUserMedia({
              video: { facingMode: { ideal: cameraFacing } },
            });
          } else {
            throw first;
          }
        }
      } else {
        // `displaySurface` only biases which tab of the picker opens; the browser
        // still shows screen, window and tab, so nothing is hidden from the user.
        const constraints = {
          video: { frameRate: 30, displaySurface: DISPLAY_SURFACE[surfaceChoice] },
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          // Ask every Chromium browser, Opera included, to offer the audio of
          // the shared screen or window when its picker can do that.
          systemAudio: 'include',
          windowAudio: 'system',
          monitorTypeSurfaces: 'include',
          surfaceSwitching: 'include',
          selfBrowserSurface: 'include',
        } as unknown as DisplayMediaStreamOptions;
        stream = await navigator.mediaDevices.getDisplayMedia(constraints);
      }
      streamRef.current = stream;
      setSurface(surfaceChoice);
      stream.getVideoTracks()[0]?.addEventListener('ended', () => stopCapture());

      const mimeType = MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type));
      optionsRef.current = {
        videoBitsPerSecond: 4_500_000,
        audioBitsPerSecond: 128_000,
        ...(mimeType ? { mimeType } : {}),
      };

      const hasStreamAudio = wireAnalyser(stream);
      setAudioSource(hasStreamAudio ? (isCamera ? 'camera' : 'screen') : null);
      if (!hasStreamAudio) {
        setAudioWarning(
          isCamera ? 'The camera gave no audio. Add your microphone below to record sound.' : '',
        );
      }

      detectorRef.current.reset();
      speechLogRef.current = [];
      setMoments([]);
      startedAtRef.current = Date.now();
      lastLoudAtRef.current = Date.now();

      const tick = () => {
        const now = Date.now();
        setElapsed(now - startedAtRef.current);

        // A backgrounded tab can suspend the audio graph, which would freeze
        // loudness detection until the user came back.
        const context = audioContextRef.current;
        if (context && context.state === 'suspended') {
          void context.resume().catch(() => undefined);
        }

        const analyser = analyserRef.current;
        if (analyser) {
          const data = new Float32Array(analyser.fftSize);
          analyser.getFloatTimeDomainData(data);
          let sum = 0;
          for (const value of data) sum += value * value;
          const rms = Math.sqrt(sum / data.length);
          const db = 20 * Math.log10(Math.max(rms, 1e-8));
          setLevel(Math.max(0, Math.min(1, (db + 60) / 60)));
          setPeakDb((current) => Math.max(current, db));
          if (db > -38) lastLoudAtRef.current = now;
          const moment = detectorRef.current.push(db, now);
          if (moment) handleMoment(moment);
        }

        const segment = {
          startMs: segmentStartRef.current,
          endMs: now,
          bytes: segmentBytes(chunksRef.current),
          hasHeader: chunksRef.current.length > 0,
        };
        const rotate = shouldRotate(segment, now, {
          maxAgeMs: MAX_SEGMENT_MS,
          quietAfterMs: QUIET_SEGMENT_MS,
          quietForMs: now - lastLoudAtRef.current,
        });
        if (rotate && !detectorRef.current.isOpen) rotateSegment();
        else if (now - segmentStartRef.current > MAX_SEGMENT_MS) rotateSegment();

        // Speech recognition stops itself on silence; its restart timer is
        // clamped in a hidden tab, so flush any pending restart on a real tick.
        listenerRef.current?.ensureRunning();
      };

      // Page timers are clamped (or stopped) in a background tab, so the
      // heartbeat also runs off recorder chunks and a worker timer.
      tickerRef.current?.stop();
      tickerRef.current = startLiveTicker({ everyMs: 1_000, onTick: tick });
      void holdWakeLock();

      beginSegment();
      if (surfaceChoice !== 'camera' && faceStreamRef.current && cameraLayoutRef.current !== 'off') {
        startFaceSegment();
      }
      setStatus('live');
    } catch (caught) {
      setStatus('idle');
      const name = caught instanceof Error ? caught.name : '';
      setError(
        isCamera
          ? name === 'NotAllowedError'
            ? 'Camera permission was refused. Allow camera and microphone for this site, then press Camera / phone again.'
            : name === 'NotFoundError'
              ? 'No camera was found on this device.'
              : name === 'NotReadableError'
                ? 'The camera is busy in another app. Close it and try again.'
                : caught instanceof Error && caught.message
                  ? caught.message
                  : 'The camera did not start.'
          : name === 'NotAllowedError'
            ? 'Screen capture was cancelled or blocked. Press Start and pick the game window when the browser asks.'
            : caught instanceof Error && caught.message
              ? caught.message
              : 'The capture did not start.',
      );
    }
    },
    [
      beginSegment,
      cameraFacing,
      handleMoment,
      rotateSegment,
      startFaceSegment,
      stopCapture,
      stopFaceCamera,
      warmEngine,
      wireAnalyser,
    ],
  );

  useEffect(
    () => () => {
      stopCapture();
      clipsRef.current.forEach((clip) => {
        if (clip.url) URL.revokeObjectURL(clip.url);
      });
    },
    [stopCapture],
  );

  function clipNow() {
    const now = Date.now();
    enqueueCut({ startMs: now - clipSecondsRef.current * 1000, endMs: now }, 'manual');
  }

  /**
   * Adds the microphone. When the share already carries video audio, the two
   * are mixed into one track so the clip keeps the video sound and adds the
   * voice; with no shared audio the microphone is the only track. Opera (and
   * some Linux setups) may give no audio with a share, so this fallback keeps
   * loud-moment detection and the clip's sound working.
   */
  async function useMicrophone() {
    const current = streamRef.current;
    if (!current) return;
    setMicBusy(true);
    setError('');
    try {
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      const videoTracks = current.getVideoTracks();
      const sharedTracks = current.getAudioTracks();
      let combined: MediaStream;
      if (sharedTracks.length > 0) {
        // MediaRecorder keeps one audio track, so mix the shared audio and
        // the microphone into a single track with the Web Audio graph.
        extraAudioTracksRef.current.forEach((track) => track.stop());
        const previousMix = mixContextRef.current;
        if (previousMix) void previousMix.close().catch(() => undefined);
        const mix = new AudioContext();
        mixContextRef.current = mix;
        void mix.resume().catch(() => undefined);
        const destination = mix.createMediaStreamDestination();
        mix.createMediaStreamSource(new MediaStream(sharedTracks)).connect(destination);
        mix.createMediaStreamSource(mic).connect(destination);
        extraAudioTracksRef.current = [...sharedTracks, ...mic.getAudioTracks()];
        combined = new MediaStream([...videoTracks, ...destination.stream.getAudioTracks()]);
      } else {
        combined = new MediaStream([...videoTracks, ...mic.getAudioTracks()]);
      }
      streamRef.current = combined;
      const wired = wireAnalyser(combined);
      const mixing = sharedTracks.length > 0;
      setAudioSource(wired ? (mixing ? 'both' : 'mic') : null);
      setAudioWarning('');
      // A new segment keeps the running buffer readable with the new audio.
      rotateSegment();
      toast.success(
        wired
          ? mixing
            ? `Microphone added — clips now mix ${surface === 'camera' ? 'the camera audio' : 'the shared audio'} and your microphone.`
            : 'Microphone added — clips now include it and loud moments use it.'
          : 'The microphone returned no audio the browser can analyse.',
      );
      if (!wired) {
        setAudioWarning('The microphone produced no analysable audio, so automatic detection is off.');
      }
    } catch (caught) {
      setAudioWarning(
        caught instanceof Error && caught.name === 'NotAllowedError'
          ? 'Microphone permission was refused, so loud moments cannot be detected. “Clip the last 30s” still works.'
          : 'No microphone was available, so loud moments cannot be detected. “Clip the last 30s” still works.',
      );
    } finally {
      setMicBusy(false);
    }
  }

  function removeClip(id: string) {
    setClips((previous) => {
      const target = previous.find((clip) => clip.id === id);
      if (target?.url) URL.revokeObjectURL(target.url);
      return previous.filter((clip) => clip.id !== id);
    });
    void deleteStoredClip(id);
  }

  function downloadClip(clip: LiveClip) {
    if (clip.url) {
      downloadUrl(clip.url, clipFileName(clip));
      return;
    }
    void (async () => {
      const blob = await clipBlob(clip);
      if (!blob) {
        toast.error('That clip is no longer in this browser’s storage.');
        return;
      }
      const url = URL.createObjectURL(blob);
      downloadUrl(url, clipFileName(clip));
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    })();
  }

  /** A restored clip loads its bytes only when it is played. */
  async function playClip(id: string) {
    const clip = clipsRef.current.find((item) => item.id === id);
    if (!clip || clip.url) return;
    const blob = await clipBlob(clip);
    if (!blob) {
      toast.error('That clip is no longer in this browser’s storage.');
      return;
    }
    const url = URL.createObjectURL(blob);
    setClips((previous) =>
      previous.map((item) => (item.id === id ? { ...item, blob, url } : item)),
    );
  }

  async function addToSources(clip: LiveClip) {
    const blob = await clipBlob(clip);
    if (!blob) {
      toast.error('That clip is no longer in this browser’s storage.');
      return;
    }
    const id = uid();
    let stored = true;
    try {
      await putVideoFile(id, blob);
    } catch {
      stored = false;
      rememberSessionFile(id, blob);
    }
    const probe = await probeBlob(blob).catch(() => null);
    onAddSource({
      id,
      kind: 'file',
      title: `${clip.title} (live)`,
      url: null,
      externalId: null,
      fileName: `${clip.title}.${clip.ext}`,
      fileSize: blob.size,
      durationS: probe?.durationS ?? clip.seconds,
      width: probe?.width ?? null,
      height: probe?.height ?? null,
      thumbnailUrl: probe?.thumbnailUrl ?? null,
      addedAt: Date.now(),
      notes: 'Clipped during a live session.',
      hasLocalFile: stored,
      liveChatId: null,
    });
    toast.success(
      stored
        ? 'Added to Sources — AutoClip and Clips can use it now.'
        : 'Added for this session only; this browser would not store the file.',
    );
  }

  function chooseCameraLayout(next: CameraLayout) {
    setCameraLayout(next);
    if (next === 'off' && faceStreamRef.current) {
      stopFaceCamera();
      setFaceNote('');
    }
  }

  /** Adds a second camera to a screen capture. It becomes the floating picture. */
  async function toggleFaceCamera() {
    if (faceCameraOn) {
      stopFaceCamera();
      setFaceNote('');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setFaceNote('This browser cannot open a camera for the overlay.');
      return;
    }
    setFaceBusy(true);
    setFaceNote('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { ideal: 24 },
        },
        audio: false,
      });
      faceStreamRef.current = stream;
      const mimeType = pickCameraRecorderMime();
      faceOptionsRef.current = {
        videoBitsPerSecond: 900_000,
        ...(mimeType ? { mimeType } : {}),
      };
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        stopFaceCamera();
        setFaceNote('The face camera ended.');
      });
      setFaceCameraOn(true);
      if (cameraLayout === 'off') setCameraLayout('square');
      if (status === 'live' && surface !== 'camera') startFaceSegment();
      toast.success('Face camera ready. It floats on screen-capture clips.');
    } catch (caught) {
      const name = caught instanceof Error ? caught.name : '';
      setFaceNote(
        name === 'NotAllowedError'
          ? 'Camera permission was refused. Allow camera access, then press Use face camera again.'
          : name === 'NotFoundError'
            ? 'No camera was found for the face overlay.'
            : name === 'NotReadableError'
              ? 'The camera is busy in another app. Close it and try again.'
              : 'The face camera did not start.',
      );
    } finally {
      setFaceBusy(false);
    }
  }

  const live = status === 'live';

  // Show the camera picture while it records, so the framing is visible.
  useEffect(() => {
    const video = previewRef.current;
    if (!video) return;
    if (live && surface === 'camera' && streamRef.current) {
      if (video.srcObject !== streamRef.current) video.srcObject = streamRef.current;
      void video.play().catch(() => undefined);
    } else {
      video.srcObject = null;
    }
  }, [live, surface, audioSource]);

  // Show the floating face camera when it is on, so the user sees what records.
  useEffect(() => {
    const video = facePreviewRef.current;
    if (!video) return;
    if (faceCameraOn && faceStreamRef.current) {
      if (video.srcObject !== faceStreamRef.current) video.srcObject = faceStreamRef.current;
      void video.play().catch(() => undefined);
    } else {
      video.srcObject = null;
    }
  }, [faceCameraOn, live, surface]);

  return (
    <div className="space-y-6">
      <SectionHeading
        title="Live clipping"
        description="Clip as you play: share the game window or use your camera or phone once. Loud moments and trigger words become clips with captions and your own title lines while the stream is still running."
        actions={
          <Badge variant="outline" className="gap-1.5">
            <Radio className="h-3 w-3" />
            {live ? `Recording · ${elapsedLabel(elapsed)}` : 'Not recording'}
          </Badge>
        }
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <MonitorPlay className="h-4 w-4" />
                1 · What to capture
              </CardTitle>
              <CardDescription>
                A whole screen, a browser window, an app window, or your camera or phone — recorded
                by the browser, on this device. Nothing is pulled from a stream URL. On a phone, open
                this page in the phone browser and press Camera / phone.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {live ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="destructive" size="lg" onClick={stopCapture}>
                    <Square className="h-4 w-4" />
                    Stop clipping
                  </Button>
                  <Badge variant="outline" className="gap-1.5">
                    {surface ? SURFACE_LABELS[surface] : 'capture'}
                  </Badge>
                  <Badge variant={audioSource ? 'secondary' : 'outline'} className="gap-1.5">
                    {audioSource === 'mic' || audioSource === 'camera' ? (
                      <Mic className="h-3 w-3" />
                    ) : audioSource === 'screen' || audioSource === 'both' ? (
                      <Volume2 className="h-3 w-3" />
                    ) : (
                      <AlertTriangle className="h-3 w-3" />
                    )}
                    {audioSource === 'mic'
                      ? 'microphone'
                      : audioSource === 'screen'
                        ? 'shared audio'
                        : audioSource === 'camera'
                          ? 'camera audio'
                          : audioSource === 'both'
                            ? surface === 'camera'
                              ? 'camera audio + microphone'
                              : 'shared audio + microphone'
                            : 'no audio'}
                  </Badge>
                  <Badge variant="outline" className="gap-1.5 tabular-nums">
                    {elapsedLabel(elapsed)}
                  </Badge>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    <Button
                      size="lg"
                      onClick={() => void startCapture('screen')}
                      disabled={status === 'starting'}
                    >
                      {status === 'starting' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Monitor className="h-4 w-4" />
                      )}
                      Entire screen
                    </Button>
                    <Button
                      size="lg"
                      variant="outline"
                      onClick={() => void startCapture('browser')}
                      disabled={status === 'starting'}
                    >
                      {status === 'starting' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Globe className="h-4 w-4" />
                      )}
                      Browser window
                    </Button>
                    <Button
                      size="lg"
                      variant="outline"
                      onClick={() => void startCapture('window')}
                      disabled={status === 'starting'}
                    >
                      {status === 'starting' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <AppWindow className="h-4 w-4" />
                      )}
                      App window
                    </Button>
                    <Button
                      size="lg"
                      variant="outline"
                      onClick={() => void startCapture('camera')}
                      disabled={status === 'starting'}
                    >
                      {status === 'starting' ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Camera className="h-4 w-4" />
                      )}
                      Camera / phone
                    </Button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span>Camera facing:</span>
                    {(
                      [
                        ['user', 'Front'],
                        ['environment', 'Back'],
                      ] as const
                    ).map(([value, label]) => (
                      <Button
                        key={value}
                        size="sm"
                        variant={cameraFacing === value ? 'default' : 'outline'}
                        className="h-7 px-2 text-xs"
                        aria-pressed={cameraFacing === value}
                        onClick={() => setCameraFacing(value)}
                      >
                        {label}
                      </Button>
                    ))}
                    <span>Used by Camera / phone. The browser picks the closest match.</span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Each screen button opens the browser’s own picker with that choice pre-selected;
                    the full list is still there, so you can change your mind. To clip an OBS scene,
                    capture the OBS preview or a projector window under <strong>App window</strong>.
                    On a phone, press <strong>Camera / phone</strong> and allow camera and microphone.
                    The phone records its own clips on that phone; it does not send the camera to
                    another device.
                  </p>
                </div>
              )}

              {live && surface === 'camera' ? (
                <video
                  ref={previewRef}
                  muted
                  playsInline
                  autoPlay
                  className="max-h-72 w-full rounded-md border bg-black object-contain"
                />
              ) : null}

              <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
                <li>Pick a source and allow the permission the browser asks for.</li>
                <li>
                  For screen captures, turn on <strong>Share audio</strong> or{' '}
                  <strong>Share system audio</strong> when the picker offers it; otherwise add your
                  microphone below. A camera records its own microphone. If no sound arrives, add
                  your microphone below.
                </li>
                <li>
                  Screen capture keeps running when you switch tabs. A camera records while this
                  page stays open, so on a phone keep this page in front. Only{' '}
                  <strong>Stop</strong>, closing this page, or the browser’s own stop control ends
                  it.
                </li>
              </ol>

              {live && !audioSource ? (
                <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <p className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>
                      {surface === 'camera'
                        ? 'The camera gave no audio, so loud moments cannot be found yet. Add your microphone below to record sound; “Clip the last 30s” still works.'
                        : 'No audio came with this share, so loud moments cannot be found yet. Press Start over, pick the tab or screen that plays the video, and tick “Share audio” or “Share system audio” in Opera’s picker. If Opera gives no audio for that window, use your microphone here.'}
                    </span>
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void useMicrophone()}
                      disabled={micBusy}
                    >
                      {micBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Mic className="h-3.5 w-3.5" />
                      )}
                      Use my microphone
                    </Button>
                    <Button size="sm" variant="ghost" onClick={stopCapture}>
                      Start over
                    </Button>
                  </div>
                  <p className="text-[11px]">
                    With a microphone alone the clip’s sound is only your microphone — the video’s
                    own audio is not captured in that case.
                  </p>
                </div>
              ) : null}

              {live && (audioSource === 'screen' || audioSource === 'camera') ? (
                <div className="space-y-1.5 rounded-md border px-3 py-2 text-xs">
                  <p>
                    {audioSource === 'camera'
                      ? 'Camera audio is being recorded. Add another microphone to mix a second voice into the same clip.'
                      : 'Shared audio is being recorded. Add your microphone to mix your voice into the same clip as the video audio.'}
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void useMicrophone()}
                    disabled={micBusy}
                  >
                    {micBusy ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Mic className="h-3.5 w-3.5" />
                    )}
                    Add my microphone too
                  </Button>
                </div>
              ) : null}

              {live && audioSource === 'mic' ? (
                <p className="text-[11px] text-muted-foreground">
                  {surface === 'camera'
                    ? 'Clips use only your microphone; the camera gave no audio.'
                    : 'Clips use only your microphone. Stop and start over to share the video’s own audio when your browser offers it.'}
                </p>
              ) : null}

              {live ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Captured audio</span>
                    <span className="tabular-nums">loudest {Math.round(peakDb)} dB</span>
                  </div>
                  <Progress value={level * 100} />
                  <p className="text-[11px] text-muted-foreground">
                    {buffered > 0
                      ? `${(buffered / 1024 / 1024).toFixed(1)} MB buffered. A quiet stretch restarts the buffer so it stays small.`
                      : 'Waiting for the first second of video…'}
                  </p>
                </div>
              ) : null}

              {audioWarning ? (
                <p className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {audioWarning}
                </p>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Scissors className="h-4 w-4" />
                2 · When to cut
              </CardTitle>
              <CardDescription>
                Auto cuts a clip when the action ends; Manual only cuts when you press the button.
                Cuts run one at a time, and a moment is never skipped because a cut is still
                running — it waits its turn.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant={mode === 'auto' ? 'default' : 'outline'}
                  aria-pressed={mode === 'auto'}
                  onClick={() => setMode('auto')}
                >
                  Auto-clip loud moments
                </Button>
                <Button
                  size="sm"
                  variant={mode === 'manual' ? 'default' : 'outline'}
                  aria-pressed={mode === 'manual'}
                  onClick={() => setMode('manual')}
                >
                  Manual only
                </Button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">Clip length</span>
                {[6, 15, 30, 45, 60].map((seconds) => (
                  <Button
                    key={seconds}
                    size="sm"
                    variant={clipSeconds === seconds ? 'default' : 'outline'}
                    aria-pressed={clipSeconds === seconds}
                    onClick={() => setClipSeconds(seconds)}
                  >
                    {seconds}s
                  </Button>
                ))}
              </div>
              <p className="text-[11px] text-muted-foreground">
                {ALL_PLATFORM_MAX_SECONDS} s is the most every platform takes. A longer clip is
                still being processed by Instagram when its relay stops waiting.
              </p>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted-foreground">Output</span>
                {(Object.keys(ASPECTS) as AspectChoice[]).map((choice) => (
                  <Button
                    key={choice}
                    size="sm"
                    variant={aspect === choice ? 'default' : 'outline'}
                    aria-pressed={aspect === choice}
                    onClick={() => setAspect(choice)}
                  >
                    {ASPECTS[choice].label.split(' · ')[0]}
                  </Button>
                ))}
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Checkbox
                    checked={captionsOn}
                    onCheckedChange={(checked) => setCaptionsOn(checked === true)}
                  />
                  Burn subtitles
                </label>
              </div>

              <div className="space-y-2 rounded-md border bg-muted/20 p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium">Floating camera overlay</span>
                  {faceCameraOn && surface !== 'camera' ? (
                    <Badge variant="secondary" className="gap-1.5">
                      <Camera className="h-3 w-3" />
                      face camera on
                    </Badge>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {CAMERA_LAYOUTS.map((layout) => (
                    <Button
                      key={layout.id}
                      size="sm"
                      variant={cameraLayout === layout.id ? 'default' : 'outline'}
                      aria-pressed={cameraLayout === layout.id}
                      title={layout.hint}
                      onClick={() => chooseCameraLayout(layout.id)}
                    >
                      {layout.label}
                    </Button>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {CAMERA_LAYOUTS.find((layout) => layout.id === cameraLayout)?.hint}
                </p>
                {surface === 'camera' ? (
                  <p className="text-[11px] text-muted-foreground">
                    Camera / phone is already the main picture. Use the floating overlay with a
                    screen capture.
                  </p>
                ) : cameraLayout !== 'off' ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void toggleFaceCamera()}
                        disabled={faceBusy || status === 'starting'}
                      >
                        {faceBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Camera className="h-3.5 w-3.5" />
                        )}
                        {faceCameraOn ? 'Turn face camera off' : 'Use face camera'}
                      </Button>
                      <span className="text-[11px] text-muted-foreground">
                        {faceCameraOn
                          ? 'The face camera records with your screen and floats on each clip.'
                          : 'Adds a second camera to a screen capture. It records while you are live.'}
                      </span>
                    </div>
                    {faceCameraOn ? (
                      <video
                        ref={facePreviewRef}
                        muted
                        playsInline
                        autoPlay
                        className="h-24 w-40 rounded-md border bg-black object-cover"
                      />
                    ) : null}
                    {faceNote ? <p className="text-[11px] text-amber-700">{faceNote}</p> : null}
                    {!faceCameraOn && live ? (
                      <p className="text-[11px] text-muted-foreground">
                        Press Use face camera now to add the floating camera to clips from this point
                        on.
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={clipNow} disabled={!live}>
                  <Scissors className="h-4 w-4" />
                  {`Clip the last ${clipSeconds}s`}
                </Button>
                {pending.length > 0 ? (
                  <Badge variant="outline" className="tabular-nums">
                    {pending.length} waiting
                  </Badge>
                ) : null}
                <span className="text-xs text-muted-foreground">
                  Captions and the title come from the words heard live, or from the clip’s own
                  sound. The look comes from AutoClip.
                </span>
              </div>

              <p className="rounded-md border bg-muted/40 px-2.5 py-2 text-[11px] text-muted-foreground">
                <span className="font-medium text-foreground">Auto clipper:</span>{' '}
                {live
                  ? [
                      mode === 'auto' ? 'on, cutting loud moments' : 'manual only',
                      audioSource ? 'watching the audio level' : 'no audio to watch',
                      spokenOn
                        ? speechState === 'listening'
                          ? 'hearing words'
                          : speechState === 'blocked'
                            ? 'microphone blocked'
                            : speechState === 'unsupported'
                              ? 'no word hearing in this browser'
                              : 'waiting for words'
                        : 'word listening off',
                      engine === 'ready'
                        ? 'video engine ready'
                        : engine === 'loading'
                          ? 'video engine loading'
                          : engine === 'failed'
                            ? 'video engine failed'
                            : 'video engine not loaded',
                      activeCut
                        ? `cutting now (${workingFor}s)`
                        : clips[0]
                          ? `last clip ${new Date(clips[0].createdAt).toLocaleTimeString()}`
                          : 'no clip yet',
                    ].join(' · ')
                  : 'stopped — press a start button in step 1.'}
              </p>

              {engine === 'failed' ? (
                <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800">
                  <p>
                    The video engine could not load, so every clip would stay an uncut recording.{' '}
                    {engineError} Press Clip again once it loads — the uncut file is never lost.
                  </p>
                  <Button size="sm" variant="outline" className="h-7 px-2" onClick={warmEngine}>
                    <RefreshCw className="h-3.5 w-3.5" />
                    Try loading it again
                  </Button>
                </div>
              ) : engine === 'loading' ? (
                <p className="text-[11px] text-muted-foreground">
                  Loading the video engine (32 MB, once) so clips can be cropped — this runs while
                  you record.
                </p>
              ) : engine === 'ready' ? (
                <p className="text-[11px] text-emerald-700">
                  Video engine ready — every cut runs on this device.
                </p>
              ) : null}

              {activeCut ? (
                <div className="space-y-1">
                  <p className="text-[11px] text-muted-foreground">
                    {activeCut.stage === 'engine'
                      ? 'Loading the video engine — 32 MB, downloaded once.'
                      : activeCut.stage === 'encoding'
                        ? 'Encoding the clip…'
                        : activeCut.stage === 'preparing'
                          ? 'Preparing the clip…'
                          : 'Working…'}{' '}
                    <span className="tabular-nums">{workingFor}s</span>
                    {pending.length > 1 ? ` · ${pending.length - 1} more waiting` : ''}
                  </p>
                  <Progress value={activeCut.progress * 100} />
                  {subtitleNote ? (
                    <p className="text-[11px] text-muted-foreground">{subtitleNote}</p>
                  ) : null}
                </div>
              ) : null}

              {moments.length > 0 ? (
                <div className="space-y-1">
                  <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    Loud moments found
                  </p>
                  <ul className="space-y-1">
                    {moments.map((moment, index) => (
                      <li
                        key={`${moment.startMs}-${index}`}
                        className="flex items-center justify-between gap-2 rounded-md border px-2 py-1.5 text-xs"
                      >
                        <span className="tabular-nums text-muted-foreground">
                          {new Date(moment.startMs).toLocaleTimeString()} ·{' '}
                          {Math.round((moment.endMs - moment.startMs) / 1000)}s · peak{' '}
                          {Math.round(moment.peakDb)} dB
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2"
                          onClick={() => enqueueCut(moment, 'loud')}
                          disabled={pending.some((item) => item.startMs === moment.startMs)}
                        >
                          {pending.some((item) => item.startMs === moment.startMs)
                            ? 'Queued'
                            : 'Clip'}
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Speech className="h-4 w-4" />
                3 · Say the word
              </CardTitle>
              <CardDescription>
                A clip is cut when one of your words is said out loud — “clip this”, “clipea esto”,
                “剪这段”, or anything you type below. Runs alongside loud-moment detection.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  size="sm"
                  variant={spokenOn ? 'default' : 'outline'}
                  aria-pressed={spokenOn}
                  onClick={() => setSpokenOn((current) => !current)}
                >
                  <Speech className="h-3.5 w-3.5" />
                  {spokenOn ? 'Listening for words' : 'Word listening off'}
                </Button>
                {live ? (
                  <Badge variant={speechState === 'listening' ? 'default' : 'outline'}>
                    {speechState === 'listening'
                      ? 'hearing'
                      : speechState === 'blocked'
                        ? 'microphone blocked'
                        : speechState === 'unsupported'
                          ? 'not available here'
                          : 'standing by'}
                  </Badge>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="live-keywords" className="text-xs">
                  Words that cut a clip
                </Label>
                <Textarea
                  id="live-keywords"
                  value={keywordText}
                  onChange={(event) => setKeywordText(event.target.value)}
                  rows={3}
                  spellCheck
                  placeholder="clip this, clip it, clipea esto, 剪这段"
                  className="font-mono text-xs"
                />
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                  <span>
                    {keywords.length === 0
                      ? 'No words yet — type one above'
                      : `${keywords.length} word${keywords.length === 1 ? '' : 's'}, separated by commas or new lines`}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-2 text-[11px]"
                    onClick={() => setKeywordText(formatKeywordInput(DEFAULT_KEYWORDS))}
                  >
                    Reset to defaults
                  </Button>
                </div>
              </div>

              <p className="text-[11px] text-muted-foreground">
                The browser hears words through your microphone — your voice, and the room when your
                speakers are on. It cannot listen to the captured tab directly. A hit cuts the last{' '}
                {KEYWORD_LEAD_MS / 1000} s up to {KEYWORD_TAIL_MS / 1000} s after the word, once per
                10 s.
              </p>
              <div className="space-y-2 rounded-lg border p-2.5">
                <Label className="text-xs">Language, subtitles and translation</Label>
                <p className="text-[11px] text-muted-foreground">
                  The Live tab and AutoClip use one language: pick it here and step 6 of AutoClip
                  shows the same one.
                </p>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="space-y-1 text-[11px] text-muted-foreground">
                    <span className="block">Language the stream speaks</span>
                    <LanguagePicker value={speechLang} onChange={setSpeechLang} />
                  </div>
                  <div className="space-y-1 text-[11px] text-muted-foreground">
                    <span className="block">Translate captions to</span>
                    <LanguagePicker value={liveTargetLang} onChange={setLiveTargetLang} />
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Checkbox
                    checked={translateLive}
                    onCheckedChange={(checked) => setTranslateLive(checked === true)}
                  />
                  Burn the translation under each spoken line
                </label>
                <p className="text-[11px] text-muted-foreground">
                  {liveTranslateNote ||
                    (canTranslate()
                      ? `When a live clip is cut, its lines are translated from ${languageLabel(speechLang)} to ${languageLabel(liveTargetLang)} with the translator built into this browser. Same audio as the cut; nothing is uploaded.`
                      : 'This browser has no built-in translator, so live captions stay in the spoken language. Chrome and Edge 138 or newer have one.')}
                </p>
              </div>

              <SubtitleUpgradePanel />

              <div className="space-y-2 rounded-lg border p-2.5">
                <Label className="text-xs">Captions and titles · automatic + your own</Label>
                <p className="text-[11px] text-muted-foreground">
                  This tab hears the words through the microphone, so play the stream out loud. It
                  writes each cut’s captions from what it hears. The cut takes its title from the
                  words inside it. You can also type your own top line and bottom line below.
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {captionsOn
                    ? 'Captions are on for live cuts.'
                    : 'Captions are off. Turn on “Burn subtitles” above.'}
                </p>
                <div className="space-y-2 rounded-md border bg-muted/20 p-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium">Your own title and caption lines</span>
                    {memeTop.trim() || memeBottom.trim() ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        onClick={clearMeme}
                      >
                        Clear
                      </Button>
                    ) : null}
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="live-meme-top" className="text-[11px] text-muted-foreground">
                      Top line — your title
                    </Label>
                    <Input
                      id="live-meme-top"
                      value={memeTop}
                      onChange={(event) => setMemeTop(event.target.value)}
                      placeholder="WHEN THE CLIP FINALLY LANDS"
                      maxLength={120}
                      className="h-8 text-xs"
                    />
                    <p className="text-[10px] text-muted-foreground">
                      Leave empty to keep the automatic title at the top.
                    </p>
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor="live-meme-bottom"
                      className="text-[11px] text-muted-foreground"
                    >
                      Bottom line — your caption
                    </Label>
                    <Input
                      id="live-meme-bottom"
                      value={memeBottom}
                      onChange={(event) => setMemeBottom(event.target.value)}
                      placeholder="GG"
                      maxLength={120}
                      className="h-8 text-xs"
                    />
                    <p className="text-[10px] text-muted-foreground">
                      Sits at the bottom of the cut. Automatic captions move up so they stay
                      readable.
                    </p>
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    Text is uppercased in the clip. AutoClip step 5 uses these same two boxes. Both
                    boxes work while a clip is cut; a clip already cut keeps its own words.
                  </p>
                </div>
                {captionsOn && live && speechState !== 'listening' ? (
                  <p className="text-[11px] text-amber-700">
                    Words are not being heard live right now. A clip cut now gets subtitles from its
                    own sound with the speech model, which takes longer. Press “Listening for
                    words” above and play the stream out loud to hear words live.
                  </p>
                ) : null}
              </div>

              {speechState === 'unsupported' ? (
                <p className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  This browser does not expose microphone speech recognition, so trigger words
                  cannot be heard live here. Subtitles are still made from each clip’s own sound
                  after the cut. Loud moments and the manual button still work. Chrome and Edge
                  have live hearing; Opera only in some builds.
                </p>
              ) : null}

              {speechState === 'blocked' ? (
                <p className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  Microphone permission was refused, so words are not heard. Allow the microphone
                  for this site, then press “Listening for words” again.
                </p>
              ) : null}

              {live && heard ? (
                <p className="text-[11px] text-muted-foreground">
                  Last heard: <span className="text-foreground">“{heard}”</span>
                </p>
              ) : null}

              {keywordHits.length > 0 ? (
                <ul className="space-y-1">
                  {keywordHits.map((hit) => (
                    <li
                      key={`${hit.at}-${hit.keyword}`}
                      className="flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                      “{hit.keyword}” · {new Date(hit.at).toLocaleTimeString()}
                    </li>
                  ))}
                </ul>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Film className="h-4 w-4" />
                4 · Your clips
              </CardTitle>
              <CardDescription>
                A clip shows up the moment it is found, so you can judge it early; it turns into a
                playable file when its cut finishes, and is saved in this browser. Download one, or
                add it to Sources so AutoClip, Clips and Convert can use it.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {error ? (
                <p className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                  {error}
                </p>
              ) : null}

              {pending.length > 0 ? (
                <ul className="space-y-2">
                  {pending.map((item) => (
                    <li key={item.id} className="rounded-lg border border-dashed p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">
                            {REASON_LABELS[item.reason]} ·{' '}
                            {new Date(item.requestedAt).toLocaleTimeString()}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {item.status === 'cutting'
                              ? 'Cutting now — the file appears here when it is done. If the bar does not move for 90 s, the uncut recording is saved instead.'
                              : 'Waiting its turn — the moment is already captured.'}
                          </p>
                        </div>
                        <Badge variant={item.status === 'cutting' ? 'default' : 'outline'}>
                          {item.status === 'cutting' ? 'cutting' : 'queued'}
                        </Badge>
                      </div>
                      {item.status === 'cutting' ? (
                        <div className="mt-2 space-y-2">
                          <Progress value={item.progress * 100} />
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] tabular-nums text-muted-foreground">
                              {stageLabel(item.stage)} · {workingFor}s
                            </span>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 px-2"
                              onClick={() => releaseCut(item.id)}
                            >
                              Give me the file now
                            </Button>
                          </div>
                          {item.stage === 'engine' && workingFor > 20 ? (
                            <p className="text-[11px] text-amber-700">
                              The 32 MB video engine is still loading. If a blocker or a weak
                              connection stops it, take the file now — it is the uncut recording.
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}

              {clips.length === 0 && pending.length === 0 ? (
                <EmptyState
                  title="No live clips yet"
                  description="Start the capture and play. Every loud moment or trigger word shows up here the moment it is found."
                  icon={<Film className="h-8 w-8" />}
                />
              ) : (
                <ul className="space-y-3">
                  {clips.map((clip) => {
                    // The card reads the manual title and caption by itself; this stays automatic text.
                    const meta = liveClipMetadata(clip, '', 'public', { manual: false });
                    // A caption warning belongs in the card, not in a second yellow box.
                    const captionNote = /captions were skipped|has no subtitles/i.test(clip.note);
                    return (
                    <li key={clip.id} className="rounded-lg border p-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{clip.title}</p>
                          <TitleAndPostCard
                            title={meta.title}
                            text={meta.description}
                            burned={clip.cues?.length ? { captions: true } : null}
                            captionLines={clip.cues?.length ?? 0}
                            captionNote={captionNote ? clip.note : undefined}
                            captionId={clip.id}
                          />
                          <p className="text-xs text-muted-foreground">
                            {clip.seconds}s · {formatClipSize(clip.size)} ·{' '}
                            {new Date(clip.createdAt).toLocaleTimeString()} ·{' '}
                            {clip.stored ? 'saved in this browser' : 'this session only'}
                          </p>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          <Button size="sm" variant="outline" onClick={() => downloadClip(clip)}>
                            <Download className="h-3.5 w-3.5" />
                            Download
                          </Button>
                          <Button size="sm" onClick={() => void addToSources(clip)}>
                            <Upload className="h-3.5 w-3.5" />
                            Add to Sources
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => removeClip(clip.id)}
                            aria-label={`Remove ${clip.title}`}
                          >
                            Remove
                          </Button>
                        </div>
                      </div>
                      {clip.note && !captionNote ? (
                        <p className="mt-2 rounded-md border border-amber-500/40 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
                          {clip.note}
                        </p>
                      ) : null}
                      {clip.url ? (
                        <video
                          className="mt-2 w-full rounded border"
                          src={clip.url}
                          controls
                          preload="metadata"
                        />
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          className="mt-2"
                          onClick={() => void playClip(clip.id)}
                        >
                          <Film className="h-3.5 w-3.5" />
                          Play this clip
                        </Button>
                      )}
                    </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Plug className="h-4 w-4" />
                What this can and cannot do
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs text-muted-foreground">
              <p className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                Records the window you pick, on this device — any game, any platform, no platform
                login needed to clip.
              </p>
              <p className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 w-3.5 shrink-0 text-emerald-600" />
                Finds loud moments and trigger words from the capture and cuts them with the same
                FFmpeg engine as AutoClip, including meme text, captions, your top and bottom lines,
                and the caption style you picked.
              </p>
              <p className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                It cannot pull a Twitch, YouTube or Kick stream URL: browsers are blocked from that,
                and it is against their terms. Sharing the window is the supported route.
              </p>
              <p className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                Keeps recording and cutting while you look at another tab here or play in another
                window: the heartbeat runs off the recorder itself, and the screen is held awake so
                it cannot sleep mid-clip.
              </p>
              <p className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                Loudness is not understanding: quiet-but-funny moments are not detected. Use “Clip the
                last 30s” for those.
              </p>
              <RealityNote>
                Nothing is uploaded and nothing is posted. A finished clip is saved on this device
                (the newest 12) and stays after Stop or a reload; the recording buffer itself is in
                this page's memory, and Remove deletes a saved clip. Download one to keep a copy
                outside the browser.
              </RealityNote>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
