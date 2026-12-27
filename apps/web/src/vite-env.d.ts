/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_PRINTER_SETUP_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
