import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative } from 'node:path';

import { ConformanceConfig } from './config.ts';
import { UnsafeUpstreamPathError } from './errors/unsafe-upstream-path.error.ts';
import { SuiteManifest } from './manifest.ts';
import { SuiteTransform } from './transform.ts';
import type { Fetcher, SyncedFile, SyncManifest, SyncPlan } from './types/sync.ts';
import { UpstreamRepository } from './upstream.ts';

/** Copies the upstream suite into the repository. */
export abstract class SuiteSync {
  public static readonly manifestFile = 'manifest.json';

  private static readonly licenseFile = 'LICENSE';

  // Upstream fixtures send process.cwd()/Readme.md, and the suite runs from this folder
  private static readonly readmeFile = 'Readme.md';

  private static readonly stagingSuffix = '.staging';
  private static readonly parentDirectory = '..';

  /** Replaces the output folder with the planned upstream files, patched, plus license and manifest. */
  public static async run(plan: SyncPlan, fetcher: Fetcher = fetch): Promise<SyncManifest> {
    const [files, license] = await Promise.all([
      UpstreamRepository.fetchFiles(plan, fetcher),
      UpstreamRepository.fetchLicense(plan.tag, fetcher),
    ]);

    // Everything is prepared before the old copy is touched, so a failure leaves it as it was
    const manifest = SuiteManifest.build(plan.tag, files);

    const syncedFiles: SyncedFile[] = [
      ...files.map((upstreamFile) => ({
        relativePath: SuiteSync.toLocalPath(upstreamFile.path),
        content: SuiteTransform.transformFile(upstreamFile, plan.tag),
      })),
      { relativePath: SuiteSync.licenseFile, content: license },
      { relativePath: SuiteSync.readmeFile, content: SuiteSync.buildReadme(plan.tag) },
      { relativePath: SuiteSync.manifestFile, content: `${JSON.stringify(manifest, null, 2)}\n` },
    ];

    await SuiteSync.replaceFolder(plan.outputDirectory, syncedFiles);

    return manifest;
  }

  private static buildReadme(tag: string): string {
    const { repository } = ConformanceConfig.upstream;

    return [
      '# NestJS adapter conformance suite',
      '',
      `Copied from ${repository} ${tag} by \`bunx nx run nest-conformance:sync\`; do not edit.`,
      '',
      'Run it with `bunx nx run platform:conformance`, or `platform:conformance:node` for the control on NodeAdapter.',
      '',
    ].join('\n');
  }

  private static toLocalPath(upstreamPath: string): string {
    const { suiteRoot } = ConformanceConfig.upstream;
    const localPath = upstreamPath.slice(suiteRoot.length + 1);
    const resolved = relative('.', join('.', localPath));
    const leavesFolder = resolved.startsWith(SuiteSync.parentDirectory) || isAbsolute(resolved);

    if (leavesFolder || !upstreamPath.startsWith(`${suiteRoot}/`)) {
      throw new UnsafeUpstreamPathError(upstreamPath);
    }

    return resolved;
  }

  private static async replaceFolder(
    outputDirectory: string,
    syncedFiles: SyncedFile[],
  ): Promise<void> {
    const stagingDirectory = `${outputDirectory}${SuiteSync.stagingSuffix}`;

    await rm(stagingDirectory, { recursive: true, force: true });

    await Promise.all(
      syncedFiles.map((syncedFile) => SuiteSync.writeSyncedFile(stagingDirectory, syncedFile)),
    );

    await rm(outputDirectory, { recursive: true, force: true });
    await rename(stagingDirectory, outputDirectory);
  }

  private static async writeSyncedFile(directory: string, syncedFile: SyncedFile): Promise<void> {
    const filePath = join(directory, syncedFile.relativePath);

    await mkdir(dirname(filePath), { recursive: true });
    await Bun.write(filePath, syncedFile.content);
  }
}
