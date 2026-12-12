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
  /** Meta app id (public). Turns on "Connect Facebook & Instagram" for each visitor. */
  readonly VITE_FACEBOOK_APP_ID?: string;
  /**
   * Address of the Node server that stores uploaded videos, e.g.
   * https://twitch-growth-os.onrender.com. Omit it (or send `same-origin`) to
   * use the deployment serving the page.
   */
  readonly VITE_MEDIA_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
