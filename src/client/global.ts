declare module '*.css';

/** The slice of Vite's `import.meta.env` the client reads. */
interface ImportMetaEnv {
  readonly DEV: boolean;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
