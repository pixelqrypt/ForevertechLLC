/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  /** Supabase project URL, e.g. https://abcdefgh.supabase.co */
  readonly VITE_SUPABASE_URL?: string;
  /** Supabase anon (public) key; row level security is what protects the data. */
  readonly VITE_SUPABASE_ANON_KEY?: string;
  /** Twitch application client id (public). Turns on "Connect with Twitch". */
  readonly VITE_TWITCH_CLIENT_ID?: string;
  /** Google OAuth client id (public). Turns on "Connect with Google" for YouTube. */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
