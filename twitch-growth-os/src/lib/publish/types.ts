/** Shared vocabulary for the publishing layer. */

export type PublishPlatform =
  | 'youtube'
  | 'tiktok'
  | 'instagram'
  | 'x'
  | 'facebook'
  | 'linkedin'
  | 'custom';

export interface PlatformInfo {
  id: PublishPlatform;
  label: string;
  /** Direct from this tab, or through a server-side relay. */
  transport: 'browser' | 'relay';
  /** What the user has to have before this can work at all. */
  requirement: string;
  note: string;
  /** Where a visitor goes to sign in or connect the account; '' for relays. */
  connectUrl: string;
}

export type Privacy = 'public' | 'unlisted' | 'private';

export interface ClipMetadata {
  title: string;
  description: string;
  tags: string[];
  privacy: Privacy;
  /** YouTube category id; '20' is Gaming. */
  categoryId: string;
}

export interface PublishResult {
  platform: PublishPlatform;
  ok: boolean;
  id?: string;
  url?: string;
  message: string;
  /** Instagram is still processing; the relay can check the same upload again. */
  pending?: boolean;
  /** The upload the relay keeps while Instagram processes it. */
  containerId?: string;
}

export interface RelayConfig {
  endpoint: string;
  token?: string;
}

export interface PublishRequest {
  fileName: string;
  file: Blob;
  metadata: ClipMetadata;
  platforms: PublishPlatform[];
}
