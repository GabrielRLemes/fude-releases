/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 'full' | 'lite' (etapa 4b); ausente = full */
  readonly VITE_FUDE_EDITION?: string;
}
