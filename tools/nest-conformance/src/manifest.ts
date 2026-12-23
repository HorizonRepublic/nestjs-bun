import { ConformanceConfig } from './config.ts';
import type { SyncManifest, UpstreamFile } from './types/sync.ts';

/** The manifest of a synced copy: the upstream SHA-256 of each file. */
export abstract class SuiteManifest {
  /** Hashes keyed by upstream path, sorted so updates show up as a small diff. */
  public static build(tag: string, files: UpstreamFile[]): SyncManifest {
    const sortedFiles = files.toSorted((a, b) => a.path.localeCompare(b.path));

    const hashes = sortedFiles.map((upstreamFile) => [
      upstreamFile.path,
      SuiteManifest.hashContent(upstreamFile.content),
    ]);

    return { tag, files: Object.fromEntries(hashes) };
  }

  /** The spec files of a synced copy, by their path in it. */
  public static listSpecs({ files }: SyncManifest): string[] {
    const { suiteRoot } = ConformanceConfig.upstream;

    return Object.keys(files)
      .filter((path) => path.endsWith('.spec.ts'))
      .map((path) => path.slice(suiteRoot.length + 1));
  }

  private static hashContent(content: string): string {
    return new Bun.CryptoHasher('sha256').update(content).digest('hex');
  }
}
