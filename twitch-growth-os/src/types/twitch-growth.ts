/**
 * Domain types for PixelClip.
 *
 * These mirror the design doc at
 * docs/superpowers/specs/2026-07-26-twitch-growth-os-design.md and the
 * signal/clip engine that sits on top of it.
 */

/* ------------------------------------------------------------------ */
/* Twitch entities                                                     */
/* ------------------------------------------------------------------ */

export interface TwitchCredentials {
  /** Twitch application client id (public identifier, not a secret). */
  clientId: string;
  /** User access token: issued by Twitch sign-in, or pasted by hand. */
  accessToken: string;
  /** Channel login being operated on, lowercase. */
  login: string;
  userId?: string;
  displayName?: string;
  /** Scopes the token actually carries, from /validate. */
  scopes?: string[];
  validatedAt?: number;
  /** Epoch ms when Twitch stops accepting the token, when known. */
  expiresAt?: number;
  /**
   * How the credential arrived: the sign-in window, a pasted token, or just a
   * channel name (public chat needs no token).
   */
  authKind?: 'oauth' | 'manual' | 'channel';
}

export interface KickCredentials {
  /** Kick app client id (public identifier, not a secret). */
  clientId: string;
  /** User access token from the Kick sign-in. */
  accessToken: string;
  refreshToken?: string;
  /** Kick channel slug, lowercase; falls back to the user name. */
  login: string;
  userId?: string;
  displayName?: string;
  /** The Kick channel slug Kick reports for this account. */
  channelSlug?: string;
  profilePicture?: string;
  /** Scopes the token actually carries. */
  scopes?: string[];
  validatedAt?: number;
  /** Epoch ms when Kick stops accepting the token, when known. */
  expiresAt?: number;
  authKind?: 'oauth';
}

export interface TwitchUser {
  id: string;
  login: string;
  displayName: string;
  profileImageUrl: string;
  description: string;
  createdAt: string;
}

export interface TwitchStreamInfo {
  id: string;
  userId: string;
  userLogin: string;
  userName: string;
  gameName: string;
  title: string;
  viewerCount: number;
  startedAt: string;
  thumbnailUrl: string;
  language: string;
}

export interface TwitchVideo {
  id: string;
  title: string;
  url: string;
  createdAt: string;
  publishedAt: string;
  duration: string;
  viewCount: number;
  thumbnailUrl: string;
  type: string;
}

export interface TwitchClip {
  id: string;
  url: string;
  editUrl: string;
  title: string;
  createdAt: string;
  creatorName: string;
  viewCount: number;
}

export interface TokenValidation {
  clientId: string;
  login: string;
  userId: string;
  scopes: string[];
  expiresInSeconds: number;
}

/* ------------------------------------------------------------------ */
/* Chat capture                                                        */
/* ------------------------------------------------------------------ */

export interface ChatMessage {
  id: string;
  /** Wall-clock time the message was received (epoch ms). */
  at: number;
  /** Milliseconds since capture started. Drives every timeline calculation. */
  offsetMs: number;
  user: string;
  text: string;
  /** Emote names used in the message, de-duplicated. */
  emotes: string[];
  isMod: boolean;
  isSub: boolean;
  color: string | null;
}

export type ChatStatus =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'closed'
  | 'error';

/* ------------------------------------------------------------------ */
/* Signal analysis                                                     */
/* ------------------------------------------------------------------ */

/** Text signals scored from captured chat with a fixed lexicon and counters. */
export interface ChatDimensions {
  /** Emotes, caps, exclamation marks and stretched words, 0..1. */
  hype: number;
  /** Positive word-list sentiment strength, 0..1. */
  positivity: number;
  /** Negative word-list sentiment strength, 0..1. */
  negativity: number;
  /** Questions and question words, 0..1. */
  curiosity: number;
  /** Share of distinct chatters and @mentions, 0..1. */
  community: number;
}

/** Heuristic label for what the chat looks like it is doing in a window. */
export type ViewerState = 'hyped' | 'curious' | 'supportive' | 'critical' | 'steady';

export interface SignalBucket {
  index: number;
  startMs: number;
  endMs: number;
  messages: number;
  uniqueChatters: number;
  emoteCount: number;
  /** Emotes per message, 0..1 normalised against the busiest bucket. */
  emoteDensity: number;
  /** -1 (negative) .. 1 (positive) mean sentiment of the bucket. */
  sentiment: number;
  /** Robust z-score of message volume against the whole session. */
  velocityZ: number;
  /** Combined 0..1 breakthrough score for the bucket. */
  score: number;
  /** Multi-dimensional chat signals for this bucket. */
  dimensions: ChatDimensions;
  /** Dominant viewer state for this bucket. */
  state: ViewerState;
}

export interface EmoteTally {
  name: string;
  count: number;
}

export interface QuoteLine {
  user: string;
  text: string;
}

export interface Moment {
  id: string;
  /** Peak bucket centre, ms from session start. */
  peakMs: number;
  startMs: number;
  endMs: number;
  messages: number;
  uniqueChatters: number;
  emoteCount: number;
  topEmotes: EmoteTally[];
  topMessages: QuoteLine[];
  sentiment: number;
  /** 0..1 breakthrough confidence. */
  score: number;
  /** 0..100 heuristic "will travel" score. */
  trendScore: number;
  /** Plain-language reasons the detector fired. */
  reasons: string[];
  /** Dominant viewer state in the clip window. */
  state: ViewerState;
  /** Multi-dimensional chat signals in the clip window. */
  dimensions: ChatDimensions;
  /** QAOA inclusion probability for this moment's QUBO bit, 0..1. */
  quantumScore: number;
  /** True when the QAOA/exact selection picked this moment. */
  quantumSelected: boolean;
  bucketIndex: number;
}

/** Session-level result of the quantum selection pass over all moments. */
export interface QuantumSummary {
  selectedIds: string[];
  method: 'qaoa' | 'exact' | 'classical';
  variables: number;
  qubits?: number;
  layers?: number;
  energy: number;
  exactEnergy?: number;
  bitstring?: string;
  elapsedMs: number;
  seed?: number;
}

export interface SignalReport {
  buckets: SignalBucket[];
  moments: Moment[];
  messageCount: number;
  uniqueChatters: number;
  durationMs: number;
  bucketMs: number;
  /** Median messages per bucket (the session's resting rate). */
  baseline: number;
  /** Median absolute deviation used for the robust z-score. */
  mad: number;
  overallSentiment: number;
  /** Multi-dimensional chat signals across the captured session. */
  dimensions: ChatDimensions;
  /** Heuristic dominant viewer state across the session. */
  dominantState: ViewerState;
  /** Number of buckets in each viewer state. */
  stateCounts: Record<ViewerState, number>;
  /** Quantum dimension: QAOA pass over the detected moments. */
  quantum: QuantumSummary;
  topEmotes: EmoteTally[];
  peakMessagesPerMinute: number;
}

export interface AnalyzeOptions {
  bucketMs?: number;
  /** Target clip length in seconds. */
  clipSeconds?: number;
  /** Robust z-score a bucket must reach to be a peak. */
  zThreshold?: number;
  /** Minimum spacing between detected moments, in ms. */
  minGapMs?: number;
  maxMoments?: number;
}

/* ------------------------------------------------------------------ */
/* Clip plans                                                          */
/* ------------------------------------------------------------------ */

export interface ClipSegment {
  startMs: number;
  endMs: number;
  momentId: string;
  /** Present when this segment came from a different, adjacent moment. */
  label: string;
}

export interface ClipPlan {
  id: string;
  title: string;
  caption: string;
  hashtags: string[];
  /** Total length of the exported clip, seconds. */
  durationS: number;
  segments: ClipSegment[];
  /** Compound clips weave two or more moments together. */
  compound: boolean;
  score: number;
  trendScore: number;
  momentIds: string[];
  /** Publish state once pushed through the Twitch proxy. */
  published: PublishedClip | null;
  /** Quantum stamp made when the clip plan was built. */
  quantum: ClipQuantumStamp | null;
}

/** Per-clip record of the quantum selection pass that chose its moments. */
export interface ClipQuantumStamp {
  /** Mean QAOA inclusion probability of the clip's moments, 0..1. */
  score: number;
  /** Inclusion probability for each segment, in order. */
  segmentScores: number[];
  method: 'qaoa' | 'exact' | 'classical';
  variables: number;
  qubits?: number;
  layers?: number;
  gamma?: number;
  beta?: number;
  energy: number;
  exactEnergy?: number;
  bitstring?: string;
  /** Short checksum of the QUBO + bitstring, for comparing copies. */
  fingerprint: string;
  /** Wall-clock epoch ms when the stamp was made. */
  stampedAt: number;
}

export interface PublishedClip {
  clipId: string;
  editUrl: string;
  createdAt: number;
}

export interface QuantumSelection {
  /** Indices into the candidate array that were selected. */
  selected: number[];
  /** QUBO energy of the selected set (lower is better). */
  energy: number;
  method: 'qaoa' | 'exact' | 'classical';
  /** Present for QAOA runs. */
  qubits?: number;
  layers?: number;
  /** Angles chosen by the grid search, reused by the QASM export. */
  gamma?: number;
  beta?: number;
  /** Bits actually measured on the best shot. */
  bitstring?: string;
  /** Number of candidate variables in the QUBO. */
  variables: number;
  /** Wall-clock time spent optimising, ms. */
  elapsedMs: number;
  /** Brute-force optimum for comparison when the space allows it. */
  exactEnergy?: number;
  /** QAOA inclusion probability per variable: P(bit i = 1), 0..1. */
  marginals?: number[];
  /** Seed used for measured shots, for reproducing the run. */
  seed?: number;
}

/* ------------------------------------------------------------------ */
/* Growth workspace (design doc data model)                            */
/* ------------------------------------------------------------------ */

export interface AgendaItem {
  id: string;
  label: string;
  done: boolean;
}

export type TimelineKind = 'session' | 'prompt' | 'cta' | 'poll' | 'idea' | 'note' | 'clip';

export interface TimelineEvent {
  id: string;
  at: number;
  kind: TimelineKind;
  label: string;
  detail?: string;
}

export interface StreamSession {
  id: string;
  title: string;
  theme: string;
  goal: string;
  status: 'live' | 'ended';
  startedAt: number;
  endedAt: number | null;
  notes: string;
  agenda: AgendaItem[];
  timeline: TimelineEvent[];
}

export type CtaKind = 'start-creating' | 'browse-gallery' | 'product' | 'custom';

export interface CtaLaunch {
  id: string;
  ctaId: string;
  sessionId: string | null;
  at: number;
  sourcePrompt: string;
  url: string;
}

export interface Cta {
  id: string;
  name: string;
  destination: string;
  kind: CtaKind;
  /** Where the CTA points on pixelqrypt.com. */
  path: string;
  sourceContext: string;
  launches: CtaLaunch[];
}

export type IdeaStatus = 'new' | 'grouped' | 'promoted' | 'archived';

export interface Idea {
  id: string;
  sessionId: string | null;
  title: string;
  description: string;
  category: 'frontend' | 'backend' | 'tracking' | 'design' | 'content' | 'other';
  status: IdeaStatus;
  votes: number;
  mergedInto: string | null;
  createdAt: number;
}

export interface PollOption {
  key: string;
  label: string;
  votes: number;
}

export interface Poll {
  id: string;
  sessionId: string | null;
  question: string;
  options: PollOption[];
  status: 'open' | 'closed';
  openedAt: number;
  closedAt: number | null;
}

export type BacklogStatus = 'todo' | 'doing' | 'shipped';

export interface BacklogItem {
  id: string;
  title: string;
  description: string;
  category: Idea['category'];
  priority: 'low' | 'medium' | 'high';
  status: BacklogStatus;
  sourceIdeaId: string | null;
  githubIssueUrl: string;
  createdAt: number;
}

export interface GrowthState {
  sessions: StreamSession[];
  activeSessionId: string | null;
  ctas: Cta[];
  ideas: Idea[];
  polls: Poll[];
  backlog: BacklogItem[];
}

/* ------------------------------------------------------------------ */
/* Video sources (any link or local file)                              */
/* ------------------------------------------------------------------ */

export type VideoSourceKind =
  | 'youtube'
  | 'twitch-vod'
  | 'twitch-clip'
  | 'vimeo'
  | 'direct'
  | 'file'
  | 'other';

export interface VideoSource {
  id: string;
  kind: VideoSourceKind;
  title: string;
  /** Remote URL for link sources; null for local files. */
  url: string | null;
  /** YouTube id, Twitch VOD id, Vimeo id, … when the URL carries one. */
  externalId: string | null;
  fileName: string | null;
  fileSize: number | null;
  durationS: number | null;
  width: number | null;
  height: number | null;
  thumbnailUrl: string | null;
  addedAt: number;
  notes: string;
  /** True when the file bytes are stored in IndexedDB on this device. */
  hasLocalFile: boolean;
  /** Populated for a YouTube source that is currently live. */
  liveChatId: string | null;
}

export interface YouTubeCredentials {
  /** Public API key: metadata only. Empty when the connection uses OAuth alone. */
  apiKey: string;
  /** OAuth token with youtube.readonly: live chat and your own broadcasts. */
  accessToken: string;
  channelTitle?: string;
  channelId?: string;
  validatedAt?: number;
  /** Epoch ms when Google stops accepting the token, when known. */
  expiresAt?: number;
  /** How the credential arrived: the Google window, or a pasted key/token. */
  authKind?: 'oauth' | 'manual';
}

export interface YouTubeVideo {
  id: string;
  title: string;
  channelTitle: string;
  description: string;
  durationS: number | null;
  thumbnailUrl: string | null;
  viewCount: number | null;
  publishedAt: string;
  liveChatId: string | null;
  isLive: boolean;
}
