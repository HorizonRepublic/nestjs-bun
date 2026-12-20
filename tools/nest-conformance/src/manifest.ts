import type { SyncManifest, UpstreamFile } from './types/sync.ts';

/** Upstream SHA-256 of each copied file, keyed by its upstream path. */
export const buildManifest = (tag: string, files: UpstreamFile[]): SyncManifest => {
  const sortedFiles = files.toSorted((a, b) => a.path.localeCompare(b.path));

  const hashes = sortedFiles.map((upstreamFile) => [
    upstreamFile.path,
    hashContent(upstreamFile.content),
  ]);

  return { tag, files: Object.fromEntries(hashes) };
};

const hashContent = (content: string): string =>
  new Bun.CryptoHasher('sha256').update(content).digest('hex');
