interface ImportMetaEnv {
  /** The API's origin; empty or unset = same-origin `/api` (see .env.example). */
  readonly PUBLIC_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
