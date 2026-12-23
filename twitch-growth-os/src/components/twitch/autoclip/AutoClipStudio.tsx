import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  Camera,
  Captions,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Film,
  Loader2,
  Palette,
  RefreshCw,
  Scissors,
  Send,
  Sparkles,
  Upload,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useLocalStorage } from '@/lib/storage';
import { loadSourceBlob } from '@/lib/sources/blob';
import { formatBytes, formatDuration, sourceKindLabel } from '@/lib/sources/url';
import { detectFromAudio } from '@/lib/autoclip/detect';
import { cuesInWindow, parseSubtitles } from '@/lib/autoclip/transcript';
import { cuesToSrt, transcribeFile } from '@/lib/autoclip/transcribe';
import { readSubtitleSettings } from '@/lib/autoclip/subtitle-settings';
import { SubtitleUpgradePanel } from '../shared/SubtitleUpgradePanel';
import {
  DEFAULT_SPOKEN_LANGUAGE,
  SPOKEN_LANGUAGE_KEY,
  TRANSLATION_KEY,
  languageLabel,
  withTranslations,
} from '@/lib/autoclip/language';
import { canTranslate, translateLines } from '@/lib/autoclip/translate';
import { candidatesFromKeywordCues, mergeCandidates } from '@/lib/autoclip/keyword-cues';
import { DEFAULT_KEYWORDS, formatKeywordInput, parseKeywordInput } from '@/lib/live/keywords';
import {
  assFromTemplate,
  CLIP_TEMPLATES,
  DEFAULT_TEMPLATE_ID,
  getTemplate,
  type TemplateId,
} from '@/lib/autoclip/templates';
import { extractAccent } from '@/lib/autoclip/palette';
import {
  buildJobs,
  buildMetadata,
  clipFileName,
  hookFromCaption,
  timestampLabel,
} from '@/lib/autoclip/plan';
import { memeBottomReserve } from '@/lib/autoclip/meme';
import { useManualLines } from '@/lib/autoclip/manual-lines';
import { inWindow, pickInWindow } from '@/lib/autoclip/window';
import {
  ALL_PLATFORM_MAX_SECONDS,
  ASPECTS,
  applyExportPreset,
  clampMaxSeconds,
  DEFAULT_AUTOCLIP_SETTINGS,
  EXPORT_PRESETS,
  matchExportPreset,
  type AspectChoice,
  type AutoClipCandidate,
  type AutoClipJob,
  type AutoClipSettings,
  type BurnedInfo,
} from '@/lib/autoclip/types';
import { ffmpegSupported, renderClip, type RenderStage } from '@/lib/autoclip/ffmpeg';
import {
  CAMERA_LAYOUTS,
  CAMERA_LAYOUT_KEY,
  cameraSourceLabel,
  pickCameraRecorderMime,
  type CameraLayout,
} from '@/lib/autoclip/camera-overlay';
import {
  DEFAULT_BRAND_LINK,
  MAX_BRAND_LINK,
  cleanBrandLink,
  clearBrandLogo,
  logoTypeOk,
  readBrandLogo,
  saveBrandLogo,
} from '@/lib/autoclip/brand-settings';
import { platformLabel } from '@/lib/publish/platforms';
import { postIssues, tidyMetadata } from '@/lib/publish/check';
import { uploadToYouTube } from '@/lib/publish/youtube';
import { postClipToRelay } from '@/lib/publish/relay';
import {
  pacedSend,
  readyPlatformsFromStorage,
  youtubeTokenReady,
  type AutoPublishConfig,
} from '@/lib/publish/auto';
import { learnedSequence, learnSummary, pickForToday, recordLearned } from '@/lib/publish/learn';
import { filterByRoom, notePost } from '@/lib/publish/limits';
import {
  finishSend,
  markDestinations,
  patchSend,
  rememberPreview,
  sendDestinations,
  startSend,
} from '@/lib/publish/activity';
import { decide, readHistory, recordPost, type BrainDecision } from '@/lib/publish/brain';
import {
  addToPool,
  entryFromDecision,
  heldMessage,
  markSending,
  poolStatus,
  removeFromPool,
  unmarkSending,
} from '@/lib/publish/pool';
import { formatSlotTime, paceSummary } from '@/lib/publish/spacing';
import type { PublishResult } from '@/lib/publish/types';
import type { VideoSource, YouTubeCredentials } from '@/types/twitch-growth';
import { toast } from 'sonner';
import { LanguagePicker } from '../shared/LanguagePicker';
import { downloadBlob } from '@/lib/download';
import { readClip, readSession, saveClip, saveSession } from '@/lib/autoclip/session';
import { Panel } from '../shared/shared';
import { TitleAndPostCard } from '../shared/TitleAndPostCard';
import { ClipPostPreview } from './ClipPostPreview';

interface AutoClipStudioProps {
  sources: VideoSource[];
  activeSourceId: string | null;
  youtubeCredentials: YouTubeCredentials | null;
  /** Destinations saved by the Studio tab's one connection card. */
  targets: AutoPublishConfig;
  /** Writes the spacing back to the same saved settings. */
  onChangeTargets: (config: AutoPublishConfig) => void;
}

interface RenderState {
  status: 'rendering' | 'done' | 'error';
  progress: number;
  size?: number;
  error?: string;
  /** Set while this clip waits for its own auto-send slot. */
  queuedFor?: number;
  /** A plain note under the clip, such as why it was not sent. */
  note?: string;
  /** The pre-post check for this clip, shown beside its Post check. */
  plan?: BrainDecision;
  /** What the render actually drew into the picture. */
  burned?: BurnedInfo;
}

const CLIPPABLE = new Set(['file', 'direct']);

/**
 * The words burned at the top of a clip: its own first words, or the post's
 * title when there is no transcript. Both the render and the preview use it, so
 * the preview shows what the file holds.
 */
function titleLineFor(job: AutoClipJob): string {
  const hook = hookFromCaption(job.caption);
  if (hook) return hook;
  const title = job.title.trim().toUpperCase();
  return title.length <= 42 ? title : `${title.slice(0, 41).trimEnd()}…`;
}

/** What is really in a finished file, in one line under the clip. */
function burnedNote(info: BurnedInfo, lines: number): string {
  const parts: string[] = [
    info.captions
      ? `Captions in the file: ${lines} line${lines === 1 ? '' : 's'}.`
      : 'No captions in this file.',
    info.title ? 'Title at the top.' : 'No title line in this file.',
    info.brand ? 'Site address and logo on it.' : 'No site address on it.',
  ];
  return parts.join(' ');
}

/** A slice length in plain words, so "1:00" can never read as an hour. */
function sliceLengthLabel(minutes: number): string {
  return minutes === 60 ? '1 hr' : `${minutes} min`;
}

export function AutoClipStudio({
  sources,
  activeSourceId,
  youtubeCredentials,
  targets,
  onChangeTargets,
}: AutoClipStudioProps) {
  const clippable = useMemo(() => sources.filter((source) => CLIPPABLE.has(source.kind)), [sources]);
  const skipped = sources.length - clippable.length;

  // The page the user left: moments, transcript and settings come back with it.
  const restored = useMemo(() => readSession(), []);

  const [sourceId, setSourceId] = useState(() => {
    const active = sources.find((source) => source.id === activeSourceId);
    if (active && CLIPPABLE.has(active.kind)) return active.id;
    const saved = restored ? sources.find((item) => item.id === restored.sourceId) : null;
    if (saved && CLIPPABLE.has(saved.kind)) return saved.id;
    return '';
  });
  const source = sources.find((item) => item.id === sourceId) ?? null;

  const [blob, setBlob] = useState<Blob | null>(null);
  const [loadingSource, setLoadingSource] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [durationS, setDurationS] = useState<number | null>(null);

  const [settings, setSettings] = useState<AutoClipSettings>(
    () => restored?.settings ?? DEFAULT_AUTOCLIP_SETTINGS,
  );
  const [templateId, setTemplateId] = useLocalStorage<TemplateId>(
    'tgos.autoclip.template.v1',
    DEFAULT_TEMPLATE_ID,
  );
  const [accent, setAccent] = useLocalStorage('tgos.autoclip.accent.v1', '#7c3aed');
  // The owner's own address and logo, burned on every clip instead of ours.
  const [brandLink, setBrandLink] = useLocalStorage('tgos.autoclip.brand-link.v1', DEFAULT_BRAND_LINK);
  const [brandLogo, setBrandLogo] = useState<Blob | null>(null);
  const [brandLogoUrl, setBrandLogoUrl] = useState<string | null>(null);
  const [brandNote, setBrandNote] = useState('');
  const brandInputRef = useRef<HTMLInputElement>(null);
  // Floating camera picture: a camera photo/clip, or an uploaded image/video.
  const [cameraLayout, setCameraLayout] = useLocalStorage<CameraLayout>(CAMERA_LAYOUT_KEY, 'off');
  const [cameraSource, setCameraSource] = useState<Blob | null>(null);
  const [cameraSourceUrl, setCameraSourceUrl] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraBusy, setCameraBusy] = useState(false);
  const [cameraRecording, setCameraRecording] = useState(false);
  const [cameraNote, setCameraNote] = useState('');
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const cameraVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraRecorderRef = useRef<MediaRecorder | null>(null);
  const cameraChunksRef = useRef<Blob[]>([]);
  const cameraAutoStopRef = useRef<number | null>(null);
  const cameraUploadRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let cancelled = false;
    void readBrandLogo().then((saved) => {
      if (!cancelled && saved) setBrandLogo(saved);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (!brandLogo) {
      setBrandLogoUrl(null);
      return;
    }
    const made = URL.createObjectURL(brandLogo);
    setBrandLogoUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [brandLogo]);
  useEffect(() => {
    if (!cameraSource) {
      setCameraSourceUrl(null);
      return;
    }
    const made = URL.createObjectURL(cameraSource);
    setCameraSourceUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [cameraSource]);
  useEffect(() => {
    const video = cameraVideoRef.current;
    if (!video) return;
    if (cameraOpen && cameraStreamRef.current) {
      if (video.srcObject !== cameraStreamRef.current) video.srcObject = cameraStreamRef.current;
      void video.play().catch(() => undefined);
    } else {
      video.srcObject = null;
    }
  }, [cameraOpen]);
  useEffect(
    () => () => {
      if (cameraAutoStopRef.current !== null) window.clearTimeout(cameraAutoStopRef.current);
      const recorder = cameraRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.ondataavailable = null;
        recorder.onstop = null;
        try {
          recorder.stop();
        } catch {
          // already stopped
        }
      }
      cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
      cameraStreamRef.current = null;
    },
    [],
  );
  // Captions and titles come from the sound. The two boxes below are optional
  // and shared with the Live tab; empty boxes leave the automatic text alone.
  const [autoCaptions, setAutoCaptions] = useLocalStorage('tgos.autoclip.auto-captions.v1', true);
  const {
    top: memeTop,
    bottom: memeBottom,
    setTop: setMemeTop,
    setBottom: setMemeBottom,
    clear: clearMeme,
  } = useManualLines();
  const manualMeme = useMemo(
    () => ({ top: memeTop.trim(), bottom: memeBottom.trim() }),
    [memeTop, memeBottom],
  );
  const activePreset = matchExportPreset(settings);
  const frame = ASPECTS[settings.aspect];
  const [matching, setMatching] = useState(false);
  const matchInputRef = useRef<HTMLInputElement>(null);
  const [detecting, setDetecting] = useState(false);
  const [detectProgress, setDetectProgress] = useState(0);
  const [candidates, setCandidates] = useState<AutoClipCandidate[]>(() => restored?.candidates ?? []);
  const [excluded, setExcluded] = useState<string[]>([]);
  // The time bar: a slice of the recording, and how many clips to take from it.
  const [windowStartMs, setWindowStartMs] = useState(() => restored?.windowStartMs ?? 0);
  // The slice length in whole minutes, 1 to 60.
  const [windowMinutes, setWindowMinutes] = useState(() => restored?.windowMinutes ?? 1);
  const [windowCount, setWindowCount] = useState(() => restored?.windowCount ?? 12);
  const [windowNote, setWindowNote] = useState('');

  const [transcript, setTranscript] = useState(() => restored?.transcript ?? '');
  // One language for the whole app: the Live tab writes this same key, so both
  // tabs burn subtitles in the language that is actually spoken.
  const [speechLang, setSpeechLang] = useLocalStorage(SPOKEN_LANGUAGE_KEY, DEFAULT_SPOKEN_LANGUAGE);
  // The user's own translation lines. Nothing is translated by the app.
  const [translationText, setTranslationText] = useLocalStorage(TRANSLATION_KEY, '');
  // The language the translated lines are in, for the built-in translator.
  const [targetLang, setTargetLang] = useLocalStorage('tgos.autoclip.target-lang.v1', 'es-ES');
  const [translating, setTranslating] = useState(false);
  const [translateNote, setTranslateNote] = useState('');
  // Speech to text of the selected file, done on this device.
  const [transcribing, setTranscribing] = useState(false);
  const [transcribeNote, setTranscribeNote] = useState('');
  const captionInputRef = useRef<HTMLInputElement>(null);
  const spokenCues = useMemo(
    () => (transcript.trim() ? parseSubtitles(transcript) : []),
    [transcript],
  );
  const translated = useMemo(
    () => withTranslations(spokenCues, translationText),
    [spokenCues, translationText],
  );
  const cues = translated.cues;
  const translationLineCount = translationText.split(/\r?\n/).filter((line) => line.trim()).length;
  const translationNote =
    cues.length === 0
      ? 'Paste a transcript above first. The translation follows its subtitle lines.'
      : !translationText.trim()
        ? 'Optional: paste one translated line per subtitle line, or a full .srt with the same times. It burns under each line, smaller.'
        : translated.match === 'none'
          ? `Your translation has ${translationLineCount} line${translationLineCount === 1 ? '' : 's'} and the subtitles have ${cues.length}. Match the counts, or paste a .srt with times.`
          : `${translated.filled} of ${translated.total} subtitle lines have a translation. It burns under the spoken line in smaller text.`;
  const translationProblem =
    cues.length > 0 && Boolean(translationText.trim()) && translated.match === 'none';
  // A count that does not match opens the box: that is where it is fixed.
  const translationBoxRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (translationProblem && translationBoxRef.current) translationBoxRef.current.open = true;
  }, [translationProblem]);
  const [keywordText, setKeywordText] = useLocalStorage(
    'tgos.live.keywords.v1',
    formatKeywordInput(DEFAULT_KEYWORDS),
  );
  const keywords = useMemo(() => parseKeywordInput(keywordText), [keywordText]);
  const jobs = useMemo(
    () => buildJobs(candidates.filter((candidate) => !excluded.includes(candidate.id)), cues),
    [candidates, excluded, cues],
  );
  // The known end of the recording: the file's own length, or the last moment.
  // 0 means the length is not known yet, so the slice is not capped.
  const recordingMs = useMemo(() => {
    const fromSource = durationS ? Math.round(durationS * 1000) : 0;
    const fromCandidates = candidates.reduce((max, candidate) => Math.max(max, candidate.endMs), 0);
    return Math.max(0, fromSource, fromCandidates);
  }, [durationS, candidates]);
  const sliceMinutes = Math.max(1, Math.min(60, windowMinutes));
  const barStart = Math.max(
    0,
    recordingMs > 0 ? Math.min(windowStartMs, Math.max(0, recordingMs - 60_000)) : windowStartMs,
  );
  // The slice is the length the user chose, and a known recording stops it at its end.
  const barEnd =
    recordingMs > 0
      ? Math.min(recordingMs, barStart + sliceMinutes * 60_000)
      : barStart + sliceMinutes * 60_000;
  // The bar covers the recording, or the chosen slice while its length is unknown.
  const barSpanMs = Math.max(recordingMs, barEnd, 60_000);
  // The To slider can reach the end of the recording, or 1 hour from the start.
  const toMaxMs = Math.max(
    barStart + 60_000,
    recordingMs > 0 ? Math.min(recordingMs, barStart + 60 * 60_000) : barStart + 60 * 60_000,
  );
  const sliceCapped = recordingMs > 0 && barEnd - barStart < sliceMinutes * 60_000;
  /** Sets the slice length in whole minutes, 1 to 60; the recording caps it. */
  const setWindowLength = useCallback(
    (minutes: number) => {
      const clamped = Math.max(1, Math.min(60, Math.round(minutes) || 1));
      setWindowMinutes(clamped);
      const capped = recordingMs > 0 && recordingMs - barStart < clamped * 60_000;
      setWindowNote(
        capped
          ? `The recording ends at ${timestampLabel(recordingMs)}, so the slice is ${timestampLabel(recordingMs - barStart)}.`
          : `Slice set to ${clamped === 60 ? '1 hour' : `${clamped} minute${clamped === 1 ? '' : 's'}`}.`,
      );
    },
    [barStart, recordingMs],
  );
  const windowRange = { startMs: barStart, endMs: barEnd, count: windowCount };
  const insideWindow = inWindow(candidates, windowRange).length;
  // Same numbers the senders use, so the line under the picks is true.
  const spacingNow = paceSummary(targets, Date.now());
  const [renders, setRenders] = useState<Record<string, RenderState>>({});
  const [renderStage, setRenderStage] = useState<RenderStage | null>(null);
  const [rendered, setRendered] = useState<Record<string, Blob>>({});
  const [rendering, setRendering] = useState(false);
  /** One clip shown as it will look on the phone: its own file and its post text. */
  const [preview, setPreview] = useState<{
    clip: Blob;
    title: string;
    text: string;
    titleLine: string;
    bottomLine?: string;
    captions: { at: number; until: number; text: string; translation?: string }[];
    burned: BurnedInfo | null;
    brandText: string;
    logoUrl: string | null;
    seconds: number;
  } | null>(null);

  const [postingId, setPostingId] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [results, setResults] = useState<Record<string, PublishResult[]>>({});
  // Posts already sent: the check uses them to spot a clip posted twice.
  const recentPosts = useMemo(() => readHistory(), [results]);

  // The source the page opened with: a restored session keeps its moments and
  // clips instead of resetting them on the first run.
  const lastSourceRef = useRef<string | null>(restored?.sourceId ?? null);
  useEffect(() => {
    // Another tab (or this app's own preview frame) writing to the same
    // localStorage key can empty `sources` for one render. Dropping the work
    // in progress for that is wrong: only a real source change resets it.
    if (!source && sourceId) return;

    const sameSource = lastSourceRef.current === (source?.id ?? null);
    lastSourceRef.current = source?.id ?? null;
    let cancelled = false;
    setBlob(null);
    setLoadError('');
    setDurationS(source?.durationS ?? null);
    if (!sameSource) {
      setCandidates([]);
      setExcluded([]);
      setWindowStartMs(0);
      // A source opens on its whole length, up to the 1 hour the bar offers.
      setWindowMinutes(Math.max(1, Math.min(60, Math.round((source?.durationS ?? 60) / 60))));
      setWindowNote('');
      setRenders({});
      setRendered({});
      setResults({});
      setDetectProgress(0);
    }

    if (!source) return;

    setLoadingSource(true);
    loadSourceBlob(source)
      .then((loaded) => {
        if (cancelled) return;
        if (!loaded) {
          setLoadError(
            source.kind === 'file'
              ? 'That file is not stored on this device (it was probably added in another browser). Re-add it in Sources.'
              : 'This source has no file the browser can read. Add the video as a file, or use a direct .mp4/.webm URL.',
          );
          return;
        }
        setBlob(loaded);
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : 'Could not load the video.');
      })
      .finally(() => {
        if (!cancelled) setLoadingSource(false);
      });

    return () => {
      cancelled = true;
    };
  }, [source?.id, source?.kind]);

  // The latest page state, so a pending batch can be written down at any time.
  const latestRef = useRef({
    sourceId,
    candidates,
    transcript,
    settings,
    windowStartMs,
    windowMinutes,
    windowCount,
  });
  latestRef.current = { sourceId, candidates, transcript, settings, windowStartMs, windowMinutes, windowCount };
  const pendingRef = useRef<AutoClipJob[]>(restored?.pending ?? []);
  const persist = useCallback((pending: AutoClipJob[]) => {
    const latest = latestRef.current;
    if (!latest.sourceId) return;
    saveSession({ ...latest, pending, savedAt: Date.now() });
  }, []);

  useEffect(() => {
    persist(pendingRef.current);
  }, [sourceId, candidates, transcript, settings, windowStartMs, windowMinutes, windowCount, persist]);

  // Finished clips are files: read them back, so a reload keeps them.
  useEffect(() => {
    if (jobs.length === 0) return;
    let cancelled = false;
    void (async () => {
      const blobs: Record<string, Blob> = {};
      const states: Record<string, RenderState> = {};
      for (const job of jobs) {
        const saved = await readClip(job.id);
        if (saved) {
          blobs[job.id] = saved;
          states[job.id] = { status: 'done', progress: 1, size: saved.size };
        }
      }
      if (cancelled || Object.keys(blobs).length === 0) return;
      setRendered((previous) => ({ ...blobs, ...previous }));
      setRenders((previous) => ({ ...states, ...previous }));
    })();
    return () => {
      cancelled = true;
    };
  }, [jobs]);

  // A batch that was still running when the page closed starts again here.
  const cutRef = useRef(cutJobs);
  cutRef.current = cutJobs;
  const resumedRef = useRef(false);
  useEffect(() => {
    if (resumedRef.current || !blob) return;
    const waiting = pendingRef.current;
    if (waiting.length === 0) return;
    resumedRef.current = true;
    toast.info(`Continuing ${waiting.length} clip${waiting.length === 1 ? '' : 's'} from before.`);
    void cutRef.current(waiting);
  }, [blob]);

  // A closed tab stops the cut, so ask first while a batch is running.
  useEffect(() => {
    if (!rendering) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [rendering]);

  // Automatic listening: the repos write captions and titles from the sound, so
  // this page starts the on-device speech model as soon as a source loads.
  const autoTriedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!autoCaptions || !blob || !sourceId) return;
    if (transcript.trim()) return;
    if (autoTriedRef.current === sourceId) return;
    autoTriedRef.current = sourceId;
    void transcribeSource();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCaptions, blob, sourceId, transcript]);

  async function detect(): Promise<AutoClipCandidate[] | null> {
    if (!blob) return null;
    if (!ffmpegSupported()) {
      toast.error('This browser cannot run WebAssembly workers, which the clipper needs.');
      return null;
    }
    setDetecting(true);
    setDetectProgress(0);
    try {
      const fromAudio = await detectFromAudio(
        blob,
        { count: settings.count, minSeconds: settings.minSeconds, maxSeconds: settings.maxSeconds },
        setDetectProgress,
      );
      const spoken = candidatesFromKeywordCues(cues, keywords, {
        minSeconds: settings.minSeconds,
        maxSeconds: settings.maxSeconds,
      });
      const found = mergeCandidates(spoken, fromAudio);
      setCandidates(found);
      setExcluded([]);
      setWindowStartMs(0);
      // The bar opens on every moment it found, up to the 1 hour it offers.
      setWindowMinutes(
        Math.max(1, Math.min(60, Math.ceil((found[found.length - 1]?.endMs ?? 0) / 60_000))),
      );
      setWindowNote('');
      setRenders({});
      setRendered({});
      toast.success(
        found.length === 0
          ? 'No clear loudness peaks. Try more clips, a longer window, or paste a transcript.'
          : spoken.length > 0
            ? `Found ${spoken.length} spoken trigger${spoken.length === 1 ? '' : 's'} and ${found.length - spoken.length} loud stretch${found.length - spoken.length === 1 ? '' : 'es'}.`
            : `Found ${found.length} loud stretch${found.length === 1 ? '' : 'es'} to cut.`,
      );
      return found;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Detection failed.');
      return null;
    } finally {
      setDetecting(false);
      setDetectProgress(0);
    }
  }

  /** Spoken triggers come from the pasted transcript, so no audio decode is needed. */
  function detectKeywords() {
    if (cues.length === 0) {
      toast.error('Paste a transcript with timestamps first, or press Listen now in step 5 to hear the video on this device.');
      return;
    }
    if (keywords.length === 0) {
      toast.error('Add at least one word that should cut a clip.');
      return;
    }
    const found = candidatesFromKeywordCues(cues, keywords, {
      minSeconds: settings.minSeconds,
      maxSeconds: settings.maxSeconds,
    });
    if (found.length === 0) {
      toast.error(
        `None of your ${keywords.length} word${keywords.length === 1 ? ' is' : 's are'} in this transcript.`,
      );
      return;
    }
    setCandidates(found);
    setExcluded([]);
    setWindowStartMs(0);
    setWindowMinutes(
      Math.max(1, Math.min(60, Math.ceil((found[found.length - 1]?.endMs ?? 0) / 60_000))),
    );
    setWindowNote('');
    setRenders({});
    setRendered({});
    toast.success(`Found ${found.length} line${found.length === 1 ? '' : 's'} where your word is said.`);
  }

  async function openCamera() {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      toast.error('This browser cannot open a camera. Upload an image or video instead.');
      return;
    }
    if (cameraOpen) return;
    setCameraBusy(true);
    setCameraNote('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      });
      cameraStreamRef.current = stream;
      stream.getVideoTracks()[0]?.addEventListener('ended', () => closeCamera());
      setCameraOpen(true);
      if (cameraLayout === 'off') setCameraLayout('square');
    } catch (caught) {
      const name = caught instanceof Error ? caught.name : '';
      setCameraNote(
        name === 'NotAllowedError'
          ? 'Camera permission was refused. Allow the camera, then press Use camera again.'
          : name === 'NotFoundError'
            ? 'No camera was found on this device.'
            : name === 'NotReadableError'
              ? 'The camera is busy in another app. Close it and try again.'
              : 'The camera did not start.',
      );
    } finally {
      setCameraBusy(false);
    }
  }

  function closeCamera() {
    if (cameraAutoStopRef.current !== null) {
      window.clearTimeout(cameraAutoStopRef.current);
      cameraAutoStopRef.current = null;
    }
    const recorder = cameraRecorderRef.current;
    cameraRecorderRef.current = null;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // already stopped
      }
    }
    cameraStreamRef.current?.getTracks().forEach((track) => track.stop());
    cameraStreamRef.current = null;
    setCameraOpen(false);
    setCameraRecording(false);
  }

  async function takePhoto() {
    const video = cameraVideoRef.current;
    if (!video || video.videoWidth === 0) {
      setCameraNote('The camera picture is not ready yet. Try again in a second.');
      return;
    }
    const scale = Math.min(1, 1280 / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(2, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((made) => resolve(made), 'image/png'),
    );
    if (!blob) {
      toast.error('The photo could not be made.');
      return;
    }
    setCameraSource(blob);
    setCameraNote('Photo ready — it stays still on every clip.');
    if (cameraLayout === 'off') setCameraLayout('square');
    toast.success('Photo ready. It stays still on every clip.');
  }

  function toggleCameraRecording() {
    if (cameraRecording) {
      const recorder = cameraRecorderRef.current;
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      return;
    }
    const stream = cameraStreamRef.current;
    if (!stream) {
      toast.error('Press Use camera first.');
      return;
    }
    const mimeType = pickCameraRecorderMime();
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, {
        videoBitsPerSecond: 1_500_000,
        ...(mimeType ? { mimeType } : {}),
      });
    } catch {
      toast.error('This browser cannot record the camera.');
      return;
    }
    const parts: Blob[] = [];
    cameraChunksRef.current = parts;
    recorder.ondataavailable = (event) => {
      if (event.data.size) parts.push(event.data);
    };
    recorder.onstop = () => {
      if (cameraAutoStopRef.current !== null) {
        window.clearTimeout(cameraAutoStopRef.current);
        cameraAutoStopRef.current = null;
      }
      setCameraRecording(false);
      cameraRecorderRef.current = null;
      const type = recorder.mimeType || mimeType || 'video/webm';
      const blob = new Blob(parts, { type });
      if (blob.size > 0) {
        setCameraSource(blob);
        setCameraNote('Camera clip ready — it loops on every cut.');
        toast.success('Camera clip ready. It loops on every cut.');
      }
    };
    recorder.start(250);
    cameraRecorderRef.current = recorder;
    setCameraRecording(true);
    if (cameraLayout === 'off') setCameraLayout('square');
    cameraAutoStopRef.current = window.setTimeout(() => {
      if (recorder.state !== 'inactive') recorder.stop();
    }, 12_000);
  }

  function takeCameraUpload(file: File) {
    if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
      toast.error('Choose an image or a video for the floating camera.');
      return;
    }
    setCameraSource(file);
    setCameraNote(
      `${file.name} ready — ${file.type.startsWith('image/') ? 'it stays still' : 'it loops'} on every clip.`,
    );
    if (cameraLayout === 'off') setCameraLayout('square');
    toast.success('Camera picture added.');
  }

  async function cutJobs(list: AutoClipJob[]) {
    if (!blob || list.length === 0) return;
    if (!ffmpegSupported()) {
      toast.error('This browser cannot run WebAssembly workers, which the clipper needs.');
      return;
    }
    setRendering(true);
    // Written down before the first cut, so a closed tab can resume this batch.
    pendingRef.current = list.filter((job) => !rendered[job.id]);
    persist(pendingRef.current);
    try {
      let clipsWithoutCaptions = 0;
      let clipsWithSkippedCaptions = 0;
      /** Rendered clips of this batch, sent once the whole batch is cut. */
      const finished: { job: AutoClipJob; clip: Blob }[] = [];
      for (const job of list) {
        if (rendered[job.id]) continue;
        const windowCues = cues.length ? cuesInWindow(cues, job.startMs, job.endMs) : [];
        setRenders((previous) => ({ ...previous, [job.id]: { status: 'rendering', progress: 0 } }));
        // Auto-send records the cut too, so the progress card shows the clip
        // from the moment it renders, not only once the upload starts.
        const autoOn = targets.enabled && targets.platforms.length > 0;
        if (autoOn) {
          startSend({
            id: job.id,
            title: job.title,
            fileName: clipFileName(
              job,
              Math.max(0, jobs.findIndex((item) => item.id === job.id)),
            ),
            size: 0,
            seconds: Math.round((job.endMs - job.startMs) / 1000),
            stage: 'processing',
            destinations: sendDestinations(targets.platforms),
          });
        }
        try {
          let burnedCaptions = false;
          const clip = await renderClip({
            file: blob,
            startMs: job.startMs,
            endMs: job.endMs,
            aspect: settings.aspect,
            cues: windowCues,
            // The clip's own first words become its title line. With no
            // transcript the post's own title goes there instead, so a clip is
            // never nameless: it says the same words the post does. A line the
            // user typed in step 5 takes the top, and their bottom line is added.
            meme: { top: manualMeme.top || titleLineFor(job), bottom: manualMeme.bottom },
            sound: null,
            // The owner's own address and logo; both are settings, not ours.
            brand: { text: brandLink, logo: brandLogo },
            camera:
              cameraSource && cameraLayout !== 'off'
                ? {
                    layout: cameraLayout as Exclude<CameraLayout, 'off'>,
                    source: cameraSource,
                  }
                : null,
            buildCaptions:
              settings.burnCaptions && windowCues.length > 0
                ? (width, height) =>
                    assFromTemplate(windowCues, {
                      width,
                      height,
                      clipStartMs: job.startMs,
                      templateId,
                      accent,
                      reservedBottom: memeBottomReserve(manualMeme, width, height),
                    })
                : undefined,
            onNotice: (message) => toast.warning(message),
            onBurned: (info) => {
              burnedCaptions = info.captions;
              setRenders((previous) => {
                const state = previous[job.id];
                return state ? { ...previous, [job.id]: { ...state, burned: info } } : previous;
              });
            },
            onStage: (next) => setRenderStage(next),
            onProgress: (ratio) => {
              setRenders((previous) => ({
                ...previous,
                [job.id]: { status: 'rendering', progress: ratio },
              }));
              if (autoOn) patchSend(job.id, { progress: ratio });
            },
          });
          setRendered((previous) => ({ ...previous, [job.id]: clip }));
          void saveClip(job.id, clip);
          pendingRef.current = pendingRef.current.filter((item) => item.id !== job.id);
          persist(pendingRef.current);
          if (autoOn) {
            rememberPreview(job.id, clip);
            patchSend(job.id, { size: clip.size, progress: 0 });
          }
          setRenders((previous) => ({
            ...previous,
            [job.id]: { ...previous[job.id], status: 'done', progress: 1, size: clip.size },
          }));
          if (settings.burnCaptions && windowCues.length === 0) clipsWithoutCaptions += 1;
          else if (settings.burnCaptions && !burnedCaptions) clipsWithSkippedCaptions += 1;

          // Auto-send runs after the whole batch is cut, so the learned pick can
          // give today's free slots to the clips that look most like accepted ones.
          if (autoOn) finished.push({ job, clip });
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Render failed.';
          setRenders((previous) => ({
            ...previous,
            [job.id]: {
              status: 'error',
              progress: 0,
              error: message,
            },
          }));
          if (autoOn) patchSend(job.id, { stage: 'failed', message });
          pendingRef.current = pendingRef.current.filter((item) => item.id !== job.id);
          persist(pendingRef.current);
        }
      }
      if (finished.length > 0) {
        // Every cut clip joins the pool with its own check. Nothing goes out
        // until the pool holds the number of ready clips the user set.
        /** Clips the check marked ready; only they may go out now. */
        const readyIds = new Set<string>();
        for (const entry of finished) {
          const plan = planJob(entry.job, entry.clip);
          const row = entryFromDecision({
            id: entry.job.id,
            title: entry.job.title,
            seconds: Math.round((entry.job.endMs - entry.job.startMs) / 1000),
            kind: 'job',
            decision: plan,
            job: entry.job,
          });
          if (row.verdict === 'ready') readyIds.add(row.id);
          addToPool(row);
          setRenders((previous) => {
            const state = previous[entry.job.id];
            return state ? { ...previous, [entry.job.id]: { ...state, plan } } : previous;
          });
        }
        const pool = poolStatus();
        const pace = paceSummary(targets, Date.now());
        if (!pool.enough) {
          const message = heldMessage(pool);
          for (const entry of finished) {
            patchSend(entry.job.id, { stage: 'waiting', message });
            setRenders((previous) => {
              const state = previous[entry.job.id];
              return state ? { ...previous, [entry.job.id]: { ...state, note: message } } : previous;
            });
          }
          toast.info(message);
        } else if (pace.used >= pace.limit) {
          // Today's limit is used up: keep the clips in the pool so they go
          // after the user resets today's count instead of failing each one.
          const message = `Auto-send has used today's ${pace.limit} clip${pace.limit === 1 ? '' : 's'}. Clips stay in the pool — press “Reset today” in Auto-send progress, then Send the best now.`;
          for (const entry of finished) {
            patchSend(entry.job.id, { stage: 'waiting', message });
            setRenders((previous) => {
              const state = previous[entry.job.id];
              return state ? { ...previous, [entry.job.id]: { ...state, note: message } } : previous;
            });
          }
          toast.info(message);
        } else {
          const goNow = finished.filter((entry) => readyIds.has(entry.job.id));
          const summary = learnSummary();
          const pick = pickForToday(
            goNow.map((entry) => ({
              id: entry.job.id,
              title: entry.job.title,
              seconds: Math.round((entry.job.endMs - entry.job.startMs) / 1000),
              startMs: entry.job.startMs,
            })),
            Math.max(1, pace.limit - pace.used),
            summary,
          );
          if (finished.length > 1) toast.success(pick.note);
          const byId = new Map(finished.map((entry) => [entry.job.id, entry]));
          // The release in the Studio tab skips these ids while they go out.
          markSending(pick.ids);
          try {
            for (const id of pick.ids) {
              const entry = byId.get(id);
              if (!entry) continue;
              removeFromPool(id);
              await queueAutoSend(entry.job, entry.clip);
            }
          } finally {
            unmarkSending(pick.ids);
          }
        }
      }
      if (settings.burnCaptions && clipsWithoutCaptions > 0) {
        toast.warning(
          clipsWithoutCaptions === 1
            ? 'One clip had no transcript lines inside its range, so it rendered without captions. Check the transcript timings in step 5.'
            : `${clipsWithoutCaptions} clips had no transcript lines inside their range, so they rendered without captions. Check the transcript timings in step 5.`,
        );
      }
      if (settings.burnCaptions && clipsWithSkippedCaptions > 0) {
        toast.warning(
          clipsWithSkippedCaptions === 1
            ? 'One clip had subtitle words, but the caption layer was skipped, so it has no subtitles.'
            : `${clipsWithSkippedCaptions} clips had subtitle words, but the caption layer was skipped, so they have no subtitles.`,
        );
      }
    } finally {
      setRendering(false);
      setRenderStage(null);
      pendingRef.current = [];
      persist([]);
    }
  }

  /** Hear the selected video and fill the line box from its speech. */
  async function transcribeSource() {
    if (!blob) {
      toast.error('Pick a video source with sound first.');
      return;
    }
    setTranscribing(true);
    setTranscribeNote('');
    try {
      const subtitleSettings = readSubtitleSettings();
      const result = await transcribeFile(blob, {
        language: speechLang,
        model: subtitleSettings.model,
        clean: subtitleSettings.clean,
        fixes: subtitleSettings.fixes,
        onNote: setTranscribeNote,
      });
      setTranscript(cuesToSrt(result.cues));
      const heard =
        result.heardSeconds < 60
          ? `${Math.max(1, result.heardSeconds)} seconds`
          : `${Math.max(1, Math.round(result.heardSeconds / 60))} minutes`;
      const done = result.truncated
        ? `Heard the first ${heard} and wrote ${result.cues.length} caption lines. A longer file stops at 30 minutes.`
        : `Wrote ${result.cues.length} caption lines from ${heard} of sound.`;
      setTranscribeNote(done);
      toast.success(done);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The transcription failed.';
      setTranscribeNote(message);
      toast.error(message);
    } finally {
      setTranscribing(false);
    }
  }

  /** Captions that already exist: read a .srt or .vtt beside the video. */
  async function loadCaptionFile(file: File) {
    try {
      const text = await file.text();
      if (parseSubtitles(text).length === 0) {
        toast.error('That file has no subtitle times this app can read. Use .srt or .vtt.');
        return;
      }
      setTranscript(text);
      const done = `Loaded ${file.name}.`;
      setTranscribeNote(done);
      toast.success(done);
    } catch {
      toast.error('That file could not be read.');
    }
  }

  /** Translate every subtitle line with the browser's own translator. */
  async function translateCues() {
    if (cues.length === 0) {
      toast.error('Paste the subtitle lines first — the translation follows them.');
      return;
    }
    setTranslating(true);
    setTranslateNote('');
    try {
      const out = await translateLines(
        cues.map((cue) => cue.text),
        speechLang,
        targetLang,
        { onNote: setTranslateNote },
      );
      setTranslationText(out.join('\n'));
      const done = `Translated ${out.length} line${out.length === 1 ? '' : 's'} with the browser.`;
      setTranslateNote(done);
      toast.success(done);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The translation failed.';
      setTranslateNote(message);
      toast.error(message);
    } finally {
      setTranslating(false);
    }
  }

  /** Keep the best clips inside the time bar and leave the rest out. */
  function pickWindow() {
    const pick = pickInWindow(candidates, windowRange);
    if (pick.ids.length === 0) {
      toast.error(pick.note);
      return;
    }
    const keep = new Set(pick.ids);
    setExcluded(
      candidates.filter((candidate) => !keep.has(candidate.id)).map((candidate) => candidate.id),
    );
    setWindowNote(pick.note);
    toast.success(pick.note);
  }

  /**
   * One press for the time bar: take the best clips inside the slice, cut them,
   * and let auto-send send each one it is allowed to send.
   */
  async function pickAndSend() {
    const pick = pickInWindow(candidates, windowRange);
    if (pick.ids.length === 0) {
      toast.error(pick.note);
      return;
    }
    const keep = new Set(pick.ids);
    const chosen = candidates.filter((candidate) => keep.has(candidate.id));
    setExcluded(candidates.filter((candidate) => !keep.has(candidate.id)).map((candidate) => candidate.id));
    setWindowNote(pick.note);
    // The jobs come from this pick, not from the state the next render sees.
    await cutJobs(buildJobs(chosen, cues));
  }

  /** Cut the clips already listed in the side panel. */
  async function renderAll() {
    await cutJobs(jobs);
  }

  /** One press: find the loud moments, then cut every one of them. */
  async function onePress() {
    if (!blob) {
      toast.error('Pick a source with a video file first.');
      return;
    }
    const found = await detect();
    if (!found || found.length === 0) return;
    setExcluded([]);
    await cutJobs(buildJobs(found, cues));
  }

  /** Keep the owner's own logo, or say why it cannot be used. */
  async function takeOwnLogo(file: File) {
    if (!logoTypeOk(file)) {
      toast.error('Use a PNG, JPEG or WebP picture for your logo.');
      return;
    }
    const ok = await saveBrandLogo(file);
    if (!ok) {
      toast.error('That logo could not be saved. Use a PNG or JPEG under 4 MB.');
      return;
    }
    setBrandLogo(file);
    setBrandNote('Your logo sits in the bottom-right corner of every clip.');
    toast.success('Your logo is saved for every clip.');
  }

  /** Back to the site's own logo. */
  async function dropOwnLogo() {
    await clearBrandLogo();
    setBrandLogo(null);
    setBrandNote('Your logo was removed. The PixelClip logo is on the clips again.');
    toast.success('Your logo was removed.');
  }

  async function matchAccent(file: File) {
    setMatching(true);
    try {
      const next = await extractAccent(file, accent);
      setAccent(next);
      setTemplateId('brand');
      toast.success(`Accent set to ${next} and the brand template selected.`);
    } catch {
      toast.error('Could not read that image.');
    } finally {
      setMatching(false);
    }
  }

  /** The transcript lines inside one clip, timed from the clip's own start. */
  function previewCues(job: AutoClipJob) {
    return cuesInWindow(cues, job.startMs, job.endMs).map((cue) => ({
      at: Math.max(0, (cue.startMs - job.startMs) / 1000),
      until: Math.max(0, (cue.endMs - job.startMs) / 1000),
      text: cue.text,
      ...(cue.translation ? { translation: cue.translation } : {}),
    }));
  }

  /** The pre-post check for one rendered clip: length, shape, words and repeats. */
  function planJob(job: AutoClipJob, clip: Blob): BrainDecision {
    return decide(
      {
        seconds: (job.endMs - job.startMs) / 1000,
        width: frame.width,
        height: frame.height,
        bytes: clip.size,
        metadata: {
          ...buildMetadata(job, { sourceTitle: source?.title ?? 'this recording' }),
          privacy: targets.privacy,
        },
      },
      { platforms: targets.platforms, recent: recentPosts },
    );
  }

  /** Auto-send one clip in its own time slot, spaced by the card's settings. */
  async function queueAutoSend(job: AutoClipJob, clip: Blob) {
    const plan = planJob(job, clip);
    // The progress card reads this row: the clip, its video and every answer.
    const activityId = startSend({
      id: job.id,
      title: job.title,
      fileName: clipFileName(
        job,
        Math.max(0, jobs.findIndex((item) => item.id === job.id)),
      ),
      size: clip.size,
      seconds: Math.round((job.endMs - job.startMs) / 1000),
      destinations: sendDestinations(targets.platforms, plan.refused),
    });
    rememberPreview(activityId, clip);
    setRenders((previous) => {
      const state = previous[job.id];
      return state ? { ...previous, [job.id]: { ...state, plan } } : previous;
    });
    // A clip that no destination can take must not spend one of the day's posts.
    if (plan.verdict === 'hold') {
      const message = `${plan.headline} ${plan.reasons.join(' ')}`.trim();
      patchSend(activityId, { stage: 'failed', message });
      toast.error(message);
      setRenders((previous) => {
        const state = previous[job.id];
        return state ? { ...previous, [job.id]: { ...state, note: message } } : previous;
      });
      return;
    }
    const outcome = await pacedSend(targets, async () => {
      setRenders((previous) => {
        const state = previous[job.id];
        return state ? { ...previous, [job.id]: { ...state, queuedFor: undefined } } : previous;
      });
      patchSend(activityId, { stage: 'sending', progress: 0 });
      const results = await publishClip(job, clip, plan, activityId);
      finishSend(activityId, results);
      return results;
    });
    if (outcome.kind === 'blocked') {
      patchSend(activityId, { stage: 'failed', message: outcome.message });
      toast.error(outcome.message);
      setRenders((previous) => {
        const state = previous[job.id];
        return state ? { ...previous, [job.id]: { ...state, note: outcome.message } } : previous;
      });
      return;
    }
    if (outcome.kind === 'scheduled') {
      patchSend(activityId, { stage: 'waiting', at: outcome.at, message: outcome.message });
      toast.success(outcome.message);
      setRenders((previous) => {
        const state = previous[job.id];
        return state ? { ...previous, [job.id]: { ...state, queuedFor: outcome.at } } : previous;
      });
      return;
    }
    if (outcome.kind === 'sent') {
      const failed = outcome.results.filter((result) => !result.ok);
      const note =
        failed.length > 0
          ? failed.map((result) => `${platformLabel(result.platform)}: ${result.message}`).join(' ')
          : `Auto-send posted this clip at ${formatSlotTime(Date.now())}.`;
      setRenders((previous) => {
        const state = previous[job.id];
        return state ? { ...previous, [job.id]: { ...state, note } } : previous;
      });
    }
  }

  /**
   * Upload one rendered clip to every destination that can take it. The plan
   * decides the words and the destinations; a refusal is reported, never sent.
   */
  async function publishClip(
    job: AutoClipJob,
    clip: Blob,
    plan: BrainDecision,
    /** Set for an auto-send, so the progress card follows this upload. */
    activityId?: string,
  ): Promise<PublishResult[]> {
    const destinations = targets.platforms;
    if (destinations.length === 0) {
      toast.error('Pick at least one destination in “Where clips go”.');
      return [];
    }

    const metadata = plan.metadata;
    const output: PublishResult[] = plan.refused.map((row) => ({
      platform: row.platform,
      ok: false,
      message: row.message,
    }));
    // The platform's own day cap is checked before an upload starts.
    const rooms = filterByRoom(
      plan.destinations.filter((platform) => destinations.includes(platform)),
    );
    output.push(
      ...rooms.refused.map((row) => ({ platform: row.platform, ok: false, message: row.message })),
    );
    const allowed = rooms.allowed;
    setPostingId(job.id);

    try {
      if (allowed.includes('youtube')) {
        if (!youtubeTokenReady(youtubeCredentials) || !youtubeCredentials?.accessToken) {
          output.push({
            platform: 'youtube',
            ok: false,
            message:
              'YouTube is not connected here (or the sign-in expired). Press Connect YouTube under “1 · Where clips go”, then post again.',
          });
        } else {
          try {
            setUploadProgress(0);
            if (activityId) markDestinations(activityId, ['youtube'], 'sending');
            const uploaded = await uploadToYouTube({
              accessToken: youtubeCredentials.accessToken,
              file: clip,
              metadata,
              onProgress: (ratio) => {
                setUploadProgress(ratio);
                if (activityId) patchSend(activityId, { progress: ratio });
              },
            });
            output.push({ platform: 'youtube', ok: true, url: uploaded.url, message: 'Uploaded to YouTube.' });
          } catch (error) {
            output.push({
              platform: 'youtube',
              ok: false,
              message: error instanceof Error ? error.message : 'YouTube upload failed.',
            });
          }
        }
      }

      const relayed = learnedSequence(
        allowed.filter((platform) => platform !== 'youtube'),
        learnSummary(),
      );
      if (relayed.length > 0) {
        if (activityId) markDestinations(activityId, relayed, 'sending');
        try {
          const relayResults = await postClipToRelay(
            { endpoint: targets.relayEndpoint, token: targets.relayToken || undefined },
            {
              fileName: clipFileName(job, Math.max(0, jobs.findIndex((item) => item.id === job.id))),
              file: clip,
              metadata,
              platforms: relayed,
            },
          );
          output.push(...relayResults);
        } catch (error) {
          const message = error instanceof Error ? error.message : 'The relay rejected the upload.';
          output.push(...relayed.map((platform) => ({ platform, ok: false, message })));
        }
      }
    } finally {
      setPostingId(null);
      setUploadProgress(0);
      if (output.some((row) => row.ok)) {
        recordPost({ title: metadata.title, bytes: clip.size, at: Date.now() });
      }
      setResults((previous) => ({ ...previous, [job.id]: output }));
      // An accepted post fills the platform's own window.
      for (const row of output) if (row.ok) notePost(row.platform);
      // Real answers only: a destination the check held back never tried.
      recordLearned(
        output.filter((row) => !plan.refused.some((refused) => refused.platform === row.platform)),
        { seconds: Math.round((job.endMs - job.startMs) / 1000) },
      );
    }
    return output;
  }

  async function publish(job: AutoClipJob) {
    const clip = rendered[job.id];
    if (!clip) return;
    const plan = planJob(job, clip);
    setRenders((previous) => {
      const state = previous[job.id];
      return state ? { ...previous, [job.id]: { ...state, plan } } : previous;
    });
    await publishClip(job, clip, plan);
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Film className="h-4 w-4" />
                2 · Pick a recording, then press once
              </CardTitle>
              <CardDescription>
                A local video file or a direct .mp4/.webm URL — the same media as the Sources tab.
                “Find moments and cut” finds loud moments and trigger words, hears captions and
                titles on this device when you ask, and renders the clips with the settings below.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {clippable.length === 0 ? (
                <EmptyState
                  title="No clippable source yet"
                  description="Add a video file (or a direct video URL) in Sources. YouTube, Twitch and Kick pages are not downloadable by the browser — add the file instead."
                  icon={<Film className="h-8 w-8" />}
                />
              ) : (
                <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                  <div className="flex-1 space-y-1.5">
                    <Label>Video</Label>
                    <Select value={sourceId} onValueChange={setSourceId}>
                      <SelectTrigger>
                        <SelectValue placeholder="Pick a source" />
                      </SelectTrigger>
                      <SelectContent>
                        {clippable.map((item) => (
                          <SelectItem key={item.id} value={item.id}>
                            {item.title} · {sourceKindLabel(item.kind)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Badge variant="outline" className="h-9 gap-1.5 px-3">
                    {loadingSource ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3 w-3" />
                    )}
                    {blob ? formatBytes(blob.size) : 'no bytes'}
                    {durationS ? ` · ${formatDuration(durationS)}` : ''}
                  </Badge>
                </div>
              )}

              {loadError ? (
                <p className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {loadError}
                </p>
              ) : null}

              {skipped > 0 ? (
                <p className="text-xs text-muted-foreground">
                  {skipped} source{skipped === 1 ? '' : 's'} in your library cannot be clipped here (page links
                  such as YouTube or Twitch — download the video first).
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 border-t pt-3">
                <Button onClick={() => void onePress()} disabled={!blob || detecting || rendering}>
                  {detecting || rendering ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Scissors className="h-4 w-4" />
                  )}
                  Find moments and cut
                </Button>
                <span className="text-[11px] text-muted-foreground">
                  {settings.count} clip{settings.count === 1 ? '' : 's'} ·{' '}
                  {ASPECTS[settings.aspect].label} ·{' '}
                  {targets.enabled ? 'auto-send on' : 'post by hand'}
                </span>
                {rendering ? (
                  <span className="text-xs text-muted-foreground">
                    {renderStage === 'engine'
                      ? 'Loading the video engine…'
                      : renderStage === 'preparing'
                        ? 'Preparing…'
                        : 'Encoding…'}
                  </span>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Scissors className="h-4 w-4" />
                3 · Detect moments
              </CardTitle>
              <CardDescription>
                Ranks sustained loudness in the audio track. It does not understand speech — paste a transcript
                below for captions and smarter titles.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <Label>Platform preset</Label>
                <div className="flex flex-wrap gap-1.5">
                  {EXPORT_PRESETS.map((preset) => {
                    const selected = activePreset?.id === preset.id;
                    return (
                      <Button
                        key={preset.id}
                        type="button"
                        size="sm"
                        variant={selected ? 'default' : 'outline'}
                        aria-pressed={selected}
                        title={preset.note}
                        onClick={() => setSettings(applyExportPreset(settings, preset))}
                      >
                        {preset.label}
                      </Button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {activePreset
                    ? activePreset.note
                    : 'A preset sets the canvas and the clip length in one click; the fields below fine-tune it.'}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {ALL_PLATFORM_MAX_SECONDS} seconds is the longest clip every platform takes. A
                  longer clip is refused before it posts, because Instagram is still processing it
                  when the relay stops waiting.
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label>Clips</Label>
                  <Select
                    value={String(settings.count)}
                    onValueChange={(value) => setSettings({ ...settings, count: Number(value) })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {[1, 2, 3, 4, 5, 6].map((count) => (
                        <SelectItem key={count} value={String(count)}>
                          {count}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Aspect</Label>
                  <Select
                    value={settings.aspect}
                    onValueChange={(value) => setSettings({ ...settings, aspect: value as AspectChoice })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(ASPECTS) as AspectChoice[]).map((aspect) => (
                        <SelectItem key={aspect} value={aspect}>
                          {ASPECTS[aspect].label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>Clip length (s)</Label>
                  <div className="flex items-center gap-2">
                    <Input
                      type="number"
                      min={5}
                      max={ALL_PLATFORM_MAX_SECONDS}
                      value={settings.minSeconds}
                      onChange={(event) => {
                        const next = Math.max(5, Number(event.target.value) || 5);
                        setSettings({
                          ...settings,
                          minSeconds: Math.min(next, settings.maxSeconds),
                        });
                      }}
                    />
                    <span className="text-xs text-muted-foreground">to</span>
                    <Input
                      type="number"
                      min={5}
                      max={ALL_PLATFORM_MAX_SECONDS}
                      value={settings.maxSeconds}
                      onChange={(event) =>
                        setSettings({
                          ...settings,
                          maxSeconds: Math.max(
                            settings.minSeconds,
                            clampMaxSeconds(Number(event.target.value)),
                          ),
                        })
                      }
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button onClick={() => void detect()} disabled={!blob || detecting || loadingSource}>
                  {detecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  Detect moments
                </Button>
                {candidates.length > 0 ? (
                  <Button variant="ghost" onClick={() => void detect()} disabled={detecting}>
                    <RefreshCw className="h-4 w-4" />
                    Re-run
                  </Button>
                ) : null}
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Checkbox
                    checked={settings.burnCaptions}
                    onCheckedChange={(checked) => setSettings({ ...settings, burnCaptions: checked === true })}
                  />
                  Burn captions
                </label>
              </div>

              {detecting ? <Progress value={detectProgress * 100} /> : null}

              {targets.enabled ? (
                <p className="text-[11px] text-muted-foreground">
                  {`Auto-send is on: one post every ${targets.gapMinutes} min, up to ${targets.perDay} a day. Change this in “1 · Where clips go”. Used today: ${spacingNow.used} of ${spacingNow.limit}.`}
                </p>
              ) : null}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Palette className="h-4 w-4" />
                4 · Look
              </CardTitle>
              <CardDescription>
                Caption style burned into the render. The tiles are CSS approximations; libass draws the real
                thing.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-3">
                {CLIP_TEMPLATES.map((template) => {
                  const selected = templateId === template.id;
                  const preview = template.preview;
                  return (
                    <button
                      key={template.id}
                      type="button"
                      onClick={() => setTemplateId(template.id)}
                      aria-pressed={selected}
                      className={`rounded-lg border p-1.5 text-left transition-colors ${
                        selected ? 'border-primary bg-primary/5' : 'hover:border-muted-foreground/40'
                      }`}
                    >
                      <span
                        className="relative flex h-20 items-end justify-center overflow-hidden rounded px-2 py-2"
                        style={{ background: preview.backdrop }}
                      >
                        <span
                          style={{
                            color: preview.box ? preview.box.color : preview.color,
                            textShadow: preview.textShadow,
                            fontSize: preview.fontSize,
                            fontWeight: preview.fontWeight,
                            textTransform: preview.textTransform,
                            letterSpacing: preview.letterSpacing,
                            background: preview.box?.background,
                            padding: preview.box?.padding,
                            borderRadius: preview.box?.radius,
                            lineHeight: 1.1,
                            textAlign: 'center',
                          }}
                        >
                          your best moment
                        </span>
                        {template.id === 'brand' ? (
                          <span
                            className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full ring-1 ring-white/70"
                            style={{ background: accent }}
                          />
                        ) : null}
                      </span>
                      <span className="mt-1 block text-xs font-medium">{template.name}</span>
                    </button>
                  );
                })}
              </div>

              <p className="text-xs text-muted-foreground">{getTemplate(templateId).description}</p>

              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1.5">
                  <Label htmlFor="accent-color">Accent</Label>
                  <input
                    id="accent-color"
                    type="color"
                    value={accent}
                    onChange={(event) => setAccent(event.target.value)}
                    className="h-9 w-14 cursor-pointer rounded border bg-transparent p-0.5"
                  />
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => matchInputRef.current?.click()}
                  disabled={matching}
                >
                  {matching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Palette className="h-4 w-4" />}
                  Match a screenshot
                </Button>
                <input
                  ref={matchInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void matchAccent(file);
                    event.target.value = '';
                  }}
                />
              </div>
              <p className="text-[11px] text-muted-foreground">
                Match a screenshot (a frame, cover or brand sheet) and the app takes its main vivid colour for the
                brand and neon templates. Nothing is uploaded.
              </p>

              <div className="space-y-2 rounded-lg border p-2.5">
                <Label className="text-xs">Your link and logo on the clip</Label>
                <div className="space-y-1">
                  <Label htmlFor="brand-link" className="text-[11px] text-muted-foreground">
                    The address at the top of the picture, beside your logo
                  </Label>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      id="brand-link"
                      className="min-w-40 flex-1"
                      value={brandLink}
                      maxLength={MAX_BRAND_LINK}
                      placeholder={DEFAULT_BRAND_LINK}
                      onChange={(event) => setBrandLink(event.target.value)}
                      onBlur={() =>
                        setBrandLink(cleanBrandLink(brandLink) || DEFAULT_BRAND_LINK)
                      }
                    />
                    {brandLogoUrl ? (
                      <img
                        src={brandLogoUrl}
                        alt="Your logo"
                        className="h-9 w-9 rounded border bg-white object-contain p-0.5"
                      />
                    ) : null}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => brandInputRef.current?.click()}
                    >
                      <Upload className="h-3.5 w-3.5" />
                      {brandLogo ? 'Change my logo' : 'Add my logo'}
                    </Button>
                    {brandLogo ? (
                      <Button size="sm" variant="ghost" onClick={() => void dropOwnLogo()}>
                        Use the site logo
                      </Button>
                    ) : null}
                    <input
                      ref={brandInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) void takeOwnLogo(file);
                      }}
                    />
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {brandNote ||
                      'The address sits at the top of every clip, right of your logo, in a small line. Empty the box to use pixelclip.tech. Your picture never leaves this device.'}
                  </p>
                </div>
              </div>

              <div className="space-y-2 rounded-lg border p-2.5">
                <Label className="text-xs">Floating camera on the clip</Label>
                <div className="flex flex-wrap items-center gap-1.5">
                  {CAMERA_LAYOUTS.map((layout) => (
                    <Button
                      key={layout.id}
                      size="sm"
                      variant={cameraLayout === layout.id ? 'default' : 'outline'}
                      aria-pressed={cameraLayout === layout.id}
                      title={layout.hint}
                      onClick={() => {
                        setCameraLayout(layout.id);
                        if (layout.id === 'off' && cameraOpen) {
                          closeCamera();
                          setCameraNote('');
                        }
                      }}
                    >
                      {layout.label}
                    </Button>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {CAMERA_LAYOUTS.find((layout) => layout.id === cameraLayout)?.hint}
                </p>
                {cameraLayout !== 'off' ? (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void openCamera()}
                        disabled={cameraBusy || cameraOpen}
                      >
                        {cameraBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Camera className="h-3.5 w-3.5" />
                        )}
                        {cameraOpen ? 'Camera on' : 'Use camera'}
                      </Button>
                      {cameraOpen ? (
                        <>
                          <Button size="sm" variant="outline" onClick={() => void takePhoto()}>
                            Take photo
                          </Button>
                          <Button
                            size="sm"
                            variant={cameraRecording ? 'destructive' : 'outline'}
                            onClick={toggleCameraRecording}
                          >
                            {cameraRecording ? 'Stop recording' : 'Record clip (12s max)'}
                          </Button>
                          <Button size="sm" variant="ghost" onClick={closeCamera}>
                            Turn camera off
                          </Button>
                        </>
                      ) : null}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => cameraUploadRef.current?.click()}
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Upload image or video
                      </Button>
                      {cameraSource ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setCameraSource(null);
                            setCameraNote('');
                          }}
                        >
                          Remove picture
                        </Button>
                      ) : null}
                      <input
                        ref={cameraUploadRef}
                        type="file"
                        accept="image/*,video/*"
                        className="hidden"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = '';
                          if (file) takeCameraUpload(file);
                        }}
                      />
                    </div>
                    {cameraOpen ? (
                      <video
                        ref={cameraVideoRef}
                        muted
                        playsInline
                        autoPlay
                        className="h-28 w-44 rounded-md border bg-black object-cover"
                      />
                    ) : null}
                    {cameraSource && cameraSourceUrl ? (
                      <div className="flex items-center gap-2">
                        {cameraSource.type.startsWith('image/') ? (
                          <img
                            src={cameraSourceUrl}
                            alt="Floating camera"
                            className="h-20 w-20 rounded-md border object-cover"
                          />
                        ) : (
                          <video
                            src={cameraSourceUrl}
                            muted
                            loop
                            playsInline
                            autoPlay
                            className="h-20 w-20 rounded-md border object-cover"
                          />
                        )}
                        <span className="text-[11px] text-muted-foreground">
                          {cameraNote || cameraSourceLabel(cameraSource)}
                        </span>
                      </div>
                    ) : cameraNote ? (
                      <p className="text-[11px] text-amber-700">{cameraNote}</p>
                    ) : (
                      <p className="text-[11px] text-muted-foreground">
                        Take a photo or record a short camera clip, or upload an image or video.
                        The picture is burned into each cut and never leaves this device.
                      </p>
                    )}
                    <p className="text-[11px] text-muted-foreground">
                      A photo stays still; a camera clip loops over the cut. It is not synced to the
                      video. Square and Circle sit in the top-right corner; Talking head Reel sits
                      as a tall 9:16 card on the right.
                    </p>
                  </div>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <Captions className="h-4 w-4" />
                5 · Captions and titles
              </CardTitle>
              <CardDescription>
                Automatic by default: the page hears the video on this device, writes the captions,
                and takes each clip’s title from the words said in it. You can also type your own
                top line and bottom line below. Empty boxes keep the automatic text. Each clip card
                then has its own title and caption boxes for the post itself.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={settings.burnCaptions}
                  onCheckedChange={(checked) =>
                    setSettings({ ...settings, burnCaptions: checked === true })
                  }
                />
                Burn the spoken words as captions
              </label>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox
                  className="mt-0.5"
                  checked={autoCaptions}
                  onCheckedChange={(checked) => setAutoCaptions(checked === true)}
                />
                <span>
                  Listen to the video and write the captions and titles for me
                  <span className="block text-[11px] text-muted-foreground">
                    The free Whisper model runs in this browser. The first run downloads the model
                    chosen in step 6 (about 40 to 250 MB). Sound never leaves your computer.
                  </span>
                </span>
              </label>

              <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs">
                {transcribing ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {transcribeNote || 'Listening to the video…'}
                  </span>
                ) : cues.length > 0 ? (
                  <span>
                    {cues.length} caption line{cues.length === 1 ? '' : 's'} ready. Each clip’s
                    title comes from the words inside it.
                  </span>
                ) : transcribeNote ? (
                  <span className="text-amber-700">{transcribeNote}</span>
                ) : (
                  <span className="text-muted-foreground">
                    {autoCaptions
                      ? 'Pick a video source above. The page starts listening by itself.'
                      : 'Automatic listening is off. Press Listen now, or paste a transcript in step 6.'}
                  </span>
                )}
              </div>

              {jobs[0]?.caption ? (
                <p className="text-xs text-muted-foreground">
                  Automatic first title:{' '}
                  <span className="font-medium text-foreground">
                    {hookFromCaption(jobs[0].caption)}
                  </span>
                </p>
              ) : null}

              <div className="space-y-2 rounded-md border bg-muted/20 p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label className="text-xs">Your own title and caption lines (optional)</Label>
                  {manualMeme.top || manualMeme.bottom ? (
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
                  <Label htmlFor="meme-top" className="text-[11px] text-muted-foreground">
                    Top line — your title
                  </Label>
                  <Input
                    id="meme-top"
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
                  <Label htmlFor="meme-bottom" className="text-[11px] text-muted-foreground">
                    Bottom line — your caption
                  </Label>
                  <Input
                    id="meme-bottom"
                    value={memeBottom}
                    onChange={(event) => setMemeBottom(event.target.value)}
                    placeholder="GG"
                    maxLength={120}
                    className="h-8 text-xs"
                  />
                  <p className="text-[10px] text-muted-foreground">
                    Sits at the bottom of the clip. Automatic captions move up so they stay
                    readable.
                  </p>
                </div>
                <p className="text-[10px] text-muted-foreground">
                  Text is uppercased in the clip. The Live tab uses these same two boxes.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void transcribeSource()}
                  disabled={!blob || transcribing}
                >
                  {transcribing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <AudioLines className="h-3.5 w-3.5" />
                  )}
                  Listen now
                </Button>
                <span className="text-[11px] text-muted-foreground">
                  You can edit the lines in step 6. The look comes from the caption style in step 4.
                </span>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                6 · Language, subtitles and translation
              </CardTitle>
              <CardDescription>
                Pick the language the stream speaks, the way Twitch does. The Live tab hears speech in
                it. A finished video is heard on this device by the free Whisper model, or you paste its
                lines or load its .srt file.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2">
              <div className="space-y-1.5">
                <Label className="text-xs">Language the stream speaks</Label>
                <LanguagePicker value={speechLang} onChange={setSpeechLang} />
                <p className="text-[11px] text-muted-foreground">
                  Search it by name. The words burned on the clip use this language, and the Live
                  tab listens for speech in the same one.
                </p>
              </div>

              <SubtitleUpgradePanel />

              <div className="space-y-1.5 border-t pt-3">
                <Label htmlFor="autoclip-transcript" className="text-xs">
                  Lines for this video (.srt, .vtt or plain text)
                </Label>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void transcribeSource()}
                    disabled={!blob || transcribing}
                  >
                    {transcribing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <AudioLines className="h-3.5 w-3.5" />
                    )}
                    Hear this video
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => captionInputRef.current?.click()}
                    disabled={transcribing}
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Load .srt / .vtt
                  </Button>
                  <input
                    ref={captionInputRef}
                    type="file"
                    accept=".srt,.vtt,text/vtt,application/x-subrip"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (file) void loadCaptionFile(file);
                    }}
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {transcribeNote ||
                    'Hear this video: speech to text on this device with the free Whisper model. The first run downloads the chosen model, then it works offline. Sound never leaves your computer.'}
                </p>
                <Textarea
                  id="autoclip-transcript"
                  value={transcript}
                  onChange={(event) => setTranscript(event.target.value)}
                  rows={5}
                  placeholder={'00:01:02,500 --> 00:01:06,000\nwe are so back'}
                  className="font-mono text-xs"
                />
              </div>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {cues.length} cue{cues.length === 1 ? '' : 's'} parsed
                </span>
                {transcript ? (
                  <Button variant="ghost" size="sm" onClick={() => setTranscript('')}>
                    Clear
                  </Button>
                ) : null}
              </div>

              <div className="space-y-2 border-t pt-3">
                <details ref={translationBoxRef} className="rounded-lg border p-3">
                  <summary className="cursor-pointer text-xs font-medium">
                    Your own translation (optional)
                    {translationText.trim() && cues.length > 0 ? (
                      <span
                        className={
                          translationProblem
                            ? 'ml-2 text-[11px] font-normal text-amber-700'
                            : 'ml-2 text-[11px] font-normal text-muted-foreground'
                        }
                      >
                        {translationProblem
                          ? 'line counts do not match'
                          : `${translated.filled} of ${translated.total} lines filled`}
                      </span>
                    ) : null}
                  </summary>
                  <div className="mt-3 space-y-1.5">
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="space-y-1 text-[11px] text-muted-foreground">
                        <span className="block">Translate from</span>
                        <span className="block h-9 pt-2 text-xs text-foreground">
                          {languageLabel(speechLang)}
                        </span>
                      </div>
                      <div className="space-y-1 text-[11px] text-muted-foreground">
                        <span className="block">Translate to</span>
                        <LanguagePicker value={targetLang} onChange={setTargetLang} />
                      </div>
                      <Button
                        size="sm"
                        onClick={() => void translateCues()}
                        disabled={translating || cues.length === 0}
                      >
                        {translating ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="h-3.5 w-3.5" />
                        )}
                        Translate
                      </Button>
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {translateNote ||
                        (canTranslate()
                          ? 'Uses the translator built into this browser. It downloads a language model once; no account, no key, and nothing is sent to a server.'
                          : 'This browser has no built-in translator. Chrome and Edge 138 or newer have one, or paste your own translation below.')}
                    </p>

                    <Label htmlFor="own-translation" className="text-xs">
                      Or write the lines yourself: one translated line per subtitle line
                    </Label>
                    <Textarea
                      id="own-translation"
                      value={translationText}
                      onChange={(event) => setTranslationText(event.target.value)}
                      rows={3}
                      className="font-mono text-xs"
                      placeholder={
                        'one translated line per subtitle line, in any language\nya volvimos'
                      }
                    />
                    <p
                      className={
                        translationProblem
                          ? 'rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-[11px] text-amber-800'
                          : 'text-[11px] text-muted-foreground'
                      }
                    >
                      {translationNote}
                    </p>
                  </div>
                </details>
              </div>

              <div className="space-y-2 border-t pt-3">
                <Label htmlFor="clip-keywords" className="text-xs">
                  Words that cut a clip
                </Label>
                <Textarea
                  id="clip-keywords"
                  value={keywordText}
                  onChange={(event) => setKeywordText(event.target.value)}
                  rows={3}
                  spellCheck
                  placeholder="clip this, clip it, clipea esto, 剪这段"
                  className="font-mono text-xs"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={detectKeywords}
                    disabled={cues.length === 0}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Find spoken words
                  </Button>
                  <span className="text-[11px] text-muted-foreground">
                    {keywords.length} word{keywords.length === 1 ? '' : 's'} · shared with the Live
                    tab
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Loudness detection reads volume only. The words above mark transcript moments
                  where you say them. Step 5 writes captions and titles from the words heard on
                  this device, and you can type your own lines there too.
                </p>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Panel
            title="Clips"
            description={
              candidates.length === 0
                ? 'Detected moments appear here. Nothing is generated until you ask.'
                : `${jobs.length} selected · ${ASPECTS[settings.aspect].label} · ${getTemplate(templateId).name}`
            }
          >
            {renderStage ? (
              <p className="mb-2 text-[11px] text-muted-foreground">
                {renderStage === 'engine'
                  ? 'Loading the video engine — 32 MB, downloaded once.'
                  : renderStage === 'preparing'
                    ? 'Preparing the clip…'
                    : 'Encoding the clip…'}
              </p>
            ) : null}
            {blob && (!settings.burnCaptions || cues.length === 0) ? (
              <p className="mb-3 rounded-md border border-amber-500/40 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                {!settings.burnCaptions
                  ? 'Captions are off, so the clips show the title at the top only. Tick “Burn the spoken words as captions” in step 5.'
                  : transcribing
                    ? 'The words are still being written, so a clip cut now has no subtitles. Wait for the caption lines, then cut.'
                    : transcript.trim()
                      ? 'The lines in step 6 have no times this app can read, so the clips get no subtitles. Use .srt times such as 00:00:04,000 --> 00:00:08,000, or press “Hear this video”.'
                      : 'No caption lines for this video yet, so the clips get no subtitles. Press “Hear this video” in step 5, or paste a transcript in step 6.'}
              </p>
            ) : null}
            <div className="mb-3 space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-medium">Time bar</p>
                <p className="text-[11px] text-muted-foreground">
                  {candidates.length === 0
                    ? 'No moments yet — this bar fills when moments are found'
                    : `${insideWindow} of ${candidates.length} moment${candidates.length === 1 ? '' : 's'} start in this slice`}
                </p>
              </div>
                <div className="relative h-7 overflow-hidden rounded-md bg-muted">
                  <span
                    className="absolute inset-y-0 border-x-2 border-primary bg-primary/20"
                    style={{
                      left: `${(barStart / barSpanMs) * 100}%`,
                      width: `${((barEnd - barStart) / barSpanMs) * 100}%`,
                    }}
                  />
                  {candidates.map((candidate) => (
                    <span
                      key={candidate.id}
                      className="absolute inset-y-1 w-0.5 bg-foreground/50"
                      style={{ left: `${Math.min(99, (candidate.startMs / barSpanMs) * 100)}%` }}
                    />
                  ))}
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="space-y-1 text-[11px] text-muted-foreground">
                    <span>From {timestampLabel(barStart)}</span>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0, barSpanMs - 60_000)}
                      step={30_000}
                      value={barStart}
                      onChange={(event) =>
                        setWindowStartMs(
                          Math.max(0, Math.min(Number(event.target.value), barEnd - 60_000)),
                        )
                      }
                      className="w-full accent-primary"
                      aria-label="Window start"
                    />
                  </label>
                  <label className="space-y-1 text-[11px] text-muted-foreground">
                    <span>To {timestampLabel(barEnd)}</span>
                    <input
                      type="range"
                      min={0}
                      max={toMaxMs}
                      step={30_000}
                      value={barEnd}
                      onChange={(event) => {
                        const end = Math.max(
                          Number(event.target.value),
                          barStart + 60_000,
                        );
                        setWindowLength(Math.max(1, Math.round((end - barStart) / 60_000)));
                      }}
                      className="w-full accent-primary"
                      aria-label="Window end"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="space-y-1 text-[11px] text-muted-foreground">
                    <span className="block">
                      Slice length · {sliceCapped ? timestampLabel(barEnd - barStart) : sliceLengthLabel(sliceMinutes)}
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={sliceMinutes}
                      onChange={(event) => setWindowLength(Number(event.target.value) || 1)}
                      className="block h-8 w-20 rounded-md border border-input bg-background px-2 text-sm"
                      aria-label="Slice length in minutes"
                    />
                  </label>
                  <div className="flex flex-wrap gap-1">
                    {[1, 5, 15, 30, 60].map((minutes) => (
                      <Button
                        key={minutes}
                        size="sm"
                        variant={sliceMinutes === minutes ? 'default' : 'outline'}
                        className="h-7 px-2 text-[11px]"
                        onClick={() => setWindowLength(minutes)}
                      >
                        {minutes === 60 ? '1 hr' : `${minutes} min`}
                      </Button>
                    ))}
                  </div>
                  <p className="max-w-xs text-[11px] text-muted-foreground">
                    {windowNote ||
                      '1 minute to 1 hour. A slice longer than the recording stops at its end.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-end gap-3">
                  <label className="space-y-1 text-[11px] text-muted-foreground">
                    <span className="block">Clips in this slice</span>
                    <input
                      type="number"
                      min={1}
                      max={48}
                      value={windowCount}
                      onChange={(event) =>
                        setWindowCount(
                          Math.max(1, Math.min(48, Math.round(Number(event.target.value)) || 1)),
                        )
                      }
                      className="block h-8 w-20 rounded-md border border-input bg-background px-2 text-sm"
                      aria-label="Clips in this slice"
                    />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={pickWindow}
                      disabled={candidates.length === 0}
                    >
                      Pick best clips
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => void renderAll()}
                      disabled={!blob || jobs.length === 0 || rendering}
                    >
                      {rendering ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Scissors className="h-3.5 w-3.5" />
                      )}
                      Render
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void pickAndSend()}
                      disabled={
                        candidates.length === 0 ||
                        !targets.enabled ||
                        targets.platforms.length === 0
                      }
                    >
                      Cut and auto-send
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={candidates.length === 0}
                      onClick={() => {
                        setExcluded([]);
                        setWindowNote('');
                      }}
                    >
                      Use all
                    </Button>
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {candidates.length === 0
                    ? 'Find moments first: press “Find moments and cut” above, or paste a transcript and press Find spoken words. Each moment adds one line to this bar.'
                    : targets.enabled && targets.platforms.length > 0
                      ? 'Drag the two ends, set how many clips you want, then press Cut and auto-send. Each line on the bar is a found moment.'
                      : 'Drag the two ends and press Pick best clips. Turn on “Auto-send finished clips” in step 1 to cut and send them in one press.'}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Clips keep cutting when you switch tabs. If you close this browser tab, the page
                  picks up the batch where it stopped when you open it again.
                </p>
            </div>
            {candidates.length === 0 ? (
              <EmptyState
                title="No moments yet"
                description="Run detection on a file above. Detection needs an audio track the browser can decode."
                icon={<Scissors className="h-8 w-8" />}
              />
            ) : (
              <ul className="space-y-3">
                {jobs.map((job, index) => {
                  const state = renders[job.id];
                  const clip = rendered[job.id];
                  const jobResults = results[job.id];
                  const captionLines = cuesInWindow(cues, job.startMs, job.endMs).length;
                  // Exactly what will be posted: tidied once here so the check and
                  // the upload read the same words.
                  const postText = tidyMetadata({
                    ...buildMetadata(job, { sourceTitle: source?.title ?? 'this recording' }),
                    privacy: targets.privacy,
                  });
                  // The card reads a manual title and caption by itself; this stays automatic text.
                  const autoText = tidyMetadata({
                    ...buildMetadata(job, {
                      sourceTitle: source?.title ?? 'this recording',
                      manual: false,
                    }),
                    privacy: targets.privacy,
                  });
                  const issues = postIssues(postText);
                  // The same check that runs before a post, here from what the
                  // list already knows: length, export shape and the words.
                  const plan =
                    state?.plan ??
                    decide(
                      {
                        seconds: (job.endMs - job.startMs) / 1000,
                        width: frame.width,
                        height: frame.height,
                        metadata: postText,
                      },
                      { platforms: targets.platforms, recent: recentPosts },
                    );
                  return (
                    <li key={job.id} className="rounded-lg border p-3">
                      <div className="flex items-start gap-2">
                        {!state && !clip ? (
                          <Checkbox
                            className="mt-1"
                            checked={!excluded.includes(job.id)}
                            onCheckedChange={(checked) =>
                              setExcluded((previous) =>
                                checked === true
                                  ? previous.filter((id) => id !== job.id)
                                  : [...previous, job.id],
                              )
                            }
                          />
                        ) : null}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{job.title}</p>
                          <p className="text-xs text-muted-foreground">
                            {timestampLabel(job.startMs)} → {timestampLabel(job.endMs)} ·{' '}
                            {Math.round((job.endMs - job.startMs) / 1000)}s · score {Math.round(job.score)}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">{job.reason}</p>
                          {job.caption ? (
                            <p className="mt-1 line-clamp-2 text-xs italic text-muted-foreground">
                              “{job.caption}”
                            </p>
                          ) : null}
                          <p
                            className={`mt-1 text-[11px] ${
                              settings.burnCaptions && captionLines === 0
                                ? 'text-amber-700'
                                : 'text-muted-foreground'
                            }`}
                          >
                            {!settings.burnCaptions
                              ? 'Captions are off — this clip renders clean.'
                              : captionLines === 0
                                ? 'No transcript lines in this range — this clip renders without captions.'
                                : `${captionLines} transcript line${captionLines === 1 ? '' : 's'} will be burned in.`}
                          </p>
                          {job.caption ? (
                            <p className="mt-0.5 text-[11px] text-muted-foreground">
                              Auto title on the clip: {hookFromCaption(job.caption)}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <TitleAndPostCard
                        title={autoText.title}
                        text={autoText.description}
                        burned={
                          state?.status === 'done' && settings.burnCaptions
                            ? state.burned ?? null
                            : null
                        }
                        captionLines={settings.burnCaptions ? captionLines : 0}
                        captionId={job.id}
                      />

                      {state?.status === 'rendering' ? <Progress className="mt-2" value={state.progress * 100} /> : null}
                      {state?.status === 'error' ? (
                        <p className="mt-2 text-xs text-destructive">{state.error}</p>
                      ) : null}
                      {state?.queuedFor ? (
                        <p className="mt-2 text-xs text-muted-foreground">
                          Auto-send: this clip posts at {formatSlotTime(state.queuedFor)}. Keep this
                          tab open.
                        </p>
                      ) : null}
                      {state?.note ? (
                        <p className="mt-2 text-xs text-amber-700">{state.note}</p>
                      ) : null}
                      {state?.status === 'done' && state.burned ? (
                        <p
                          className={`mt-1 text-[11px] ${
                            state.burned.captions && state.burned.title
                              ? 'text-muted-foreground'
                              : 'text-amber-700'
                          }`}
                        >
                          {burnedNote(state.burned, captionLines)}
                        </p>
                      ) : null}

                      {clip && state?.status === 'done' ? (
                        <div className="mt-2 space-y-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button size="sm" variant="outline" onClick={() => downloadBlob(clipFileName(job, index), clip)}>
                              <Download className="h-3.5 w-3.5" />
                              {formatBytes(state.size ?? clip.size)}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setPreview({
                                  clip,
                                  title: postText.title,
                                  text: postText.description,
                                  titleLine: manualMeme.top || titleLineFor(job),
                                  bottomLine: manualMeme.bottom,
                                  captions: previewCues(job),
                                  burned: state?.burned ?? null,
                                  brandText: brandLink || DEFAULT_BRAND_LINK,
                                  logoUrl: brandLogoUrl,
                                  seconds: Math.round((job.endMs - job.startMs) / 1000),
                                })
                              }
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Preview before send
                            </Button>
                            <Button
                              size="sm"
                              onClick={() => void publish(job)}
                              disabled={postingId !== null || targets.platforms.length === 0}
                            >
                              {postingId === job.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Send className="h-3.5 w-3.5" />
                              )}
                              Post
                            </Button>
                          </div>

                          <div className="rounded-md border bg-muted/40 px-2 py-1.5 text-[11px]">
                            <p className="font-medium">Post check</p>
                            {issues.length === 0 ? (
                              <p className="text-emerald-700">No words to fix.</p>
                            ) : (
                              <ul className="mt-1 space-y-1 text-amber-700">
                                {issues.map((issue) => (
                                  <li key={`${issue.field}-${issue.message}`}>
                                    {issue.message} {issue.hint}
                                  </li>
                                ))}
                              </ul>
                            )}
                            {targets.platforms.length > 0 ? (
                              <p
                                className={`mt-1 ${
                                  plan.verdict === 'hold' ? 'text-amber-700' : 'text-muted-foreground'
                                }`}
                              >
                                Check score {plan.score} of 100 · {plan.destinations.length} of{' '}
                                {targets.platforms.length} destinations can take this clip.
                              </p>
                            ) : null}
                            {plan.refused.length > 0 ? (
                              <ul className="mt-1 space-y-1 text-amber-700">
                                {plan.refused.map((row) => (
                                  <li key={row.platform}>
                                    Not to {platformLabel(row.platform)}: {row.message}
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                            {plan.reasons.find(
                              (line) => line.includes('same file') || line.includes('You posted a clip'),
                            ) ? (
                              <p className="mt-1 text-amber-700">
                                {
                                  plan.reasons.find(
                                    (line) =>
                                      line.includes('same file') || line.includes('You posted a clip'),
                                  )
                                }
                              </p>
                            ) : null}
                            <p className="mt-1 text-muted-foreground">
                              This checks the words, the length, the shape and the size. It cannot
                              hear the music or know who recorded the stream.
                            </p>
                          </div>

                          {postingId === job.id && uploadProgress > 0 ? (
                            <Progress value={uploadProgress * 100} />
                          ) : null}

                          {jobResults?.length ? (
                            <ul className="space-y-1">
                              {jobResults.map((result) => (
                                <li key={result.platform} className="text-xs">
                                  {result.ok ? (
                                    <span className="text-emerald-700">
                                      {platformLabel(result.platform)}:{' '}
                                      {result.url ? (
                                        <a className="underline" href={result.url} target="_blank" rel="noreferrer noopener">
                                          {result.url}
                                        </a>
                                      ) : (
                                        result.message
                                      )}
                                    </span>
                                  ) : (
                                    <span className="text-amber-700">
                                      {platformLabel(result.platform)}: {result.message}
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

        </div>
      </div>

      {preview ? (
        <ClipPostPreview
          clip={preview.clip}
          title={preview.title}
          text={preview.text}
          titleLine={preview.titleLine}
          bottomLine={preview.bottomLine}
          captions={preview.captions}
          burned={preview.burned}
          brandText={preview.brandText}
          logoUrl={preview.logoUrl}
          seconds={preview.seconds}
          aspect={settings.aspect}
          templateId={templateId}
          accent={accent}
          autosend={{
            enabled: targets.enabled,
            platforms: targets.platforms,
            gapMinutes: targets.gapMinutes,
            perDay: targets.perDay,
            privacy: targets.privacy,
            poolReady: poolStatus().ready,
            poolThreshold: poolStatus().threshold,
          }}
          onEnableAutosend={() => {
            const ready = readyPlatformsFromStorage();
            if (ready.length === 0) {
              toast.error(
                'Connect YouTube or Facebook & Instagram under “1 · Where clips go” first.',
              );
              return;
            }
            const selected = targets.platforms.filter((platform) => ready.includes(platform));
            onChangeTargets({
              ...targets,
              enabled: true,
              platforms: selected.length > 0 ? selected : ready,
            });
          }}
          onClose={() => setPreview(null)}
        />
      ) : null}
    </div>
  );
}
