/** A file of the upstream NestJS repository at the synced tag. */
export interface UpstreamFile {
  path: string;
  content: string;
}

/** Where the synced copy goes and which upstream folders it takes. */
export interface SyncPlan {
  tag: string;
  folders: string[];

  /** Paths left out, although a folder has them. */
  skipped?: RegExp;
  outputDirectory: string;
}

/** Upstream path and SHA-256 of every copied file, so updates show up as a diff. */
export interface SyncManifest {
  tag: string;
  files: Record<string, string>;
}

/** Fetches a URL; `fetch` in production, a stub in tests. */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

/** A file of the synced copy, relative to the output folder. */
export interface SyncedFile {
  relativePath: string;
  content: string;
}
