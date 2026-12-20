import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative } from 'node:path';

import { upstreamSource } from './config.ts';
import { UnsafeUpstreamPathError } from './errors/unsafe-upstream-path.error.ts';
import { buildManifest } from './manifest.ts';
import { transformFile } from './transform.ts';
import type { Fetcher, SyncManifest, SyncPlan } from './types/sync.ts';
import { fetchUpstreamFiles, fetchUpstreamLicense } from './upstream.ts';

interface SyncedFile {
  relativePath: string;
  content: string;
}

/** Replaces the output folder with the planned upstream files, patched, plus license and manifest. */
export const syncConformanceSuite = async (
  plan: SyncPlan,
  fetcher: Fetcher = fetch,
): Promise<SyncManifest> => {
  const [files, license] = await Promise.all([
    fetchUpstreamFiles(plan, fetcher),
    fetchUpstreamLicense(plan.tag, fetcher),
  ]);

  // Everything is prepared before the old copy is touched, so a failure leaves it as it was
  const manifest = buildManifest(plan.tag, files);

  const syncedFiles: SyncedFile[] = [
    ...files.map((upstreamFile) => ({
      relativePath: toLocalPath(upstreamFile.path),
      content: transformFile(upstreamFile, plan.tag),
    })),
    { relativePath: 'LICENSE', content: license },

    // Upstream fixtures send process.cwd()/Readme.md, and the suite runs from this folder
    { relativePath: 'Readme.md', content: buildReadme(plan.tag) },
    { relativePath: 'manifest.json', content: `${JSON.stringify(manifest, null, 2)}\n` },
  ];

  await replaceFolder(plan.outputDirectory, syncedFiles);

  return manifest;
};

const buildReadme = (tag: string): string =>
  [
    '# NestJS adapter conformance suite',
    '',
    `Copied from ${upstreamSource.repository} ${tag} by \`bunx nx run nest-conformance:sync\`; do not edit.`,
    '',
    'Run it with `bunx nx run platform:conformance`, or `platform:conformance:node` for the control on NodeAdapter.',
    '',
  ].join('\n');

const toLocalPath = (upstreamPath: string): string => {
  const localPath = upstreamPath.slice(upstreamSource.suiteRoot.length + 1);
  const resolved = relative('.', join('.', localPath));
  const leavesFolder = resolved.startsWith('..') || isAbsolute(resolved);

  if (leavesFolder || !upstreamPath.startsWith(`${upstreamSource.suiteRoot}/`)) {
    throw new UnsafeUpstreamPathError(upstreamPath);
  }

  return resolved;
};

const replaceFolder = async (outputDirectory: string, syncedFiles: SyncedFile[]): Promise<void> => {
  const stagingDirectory = `${outputDirectory}.staging`;

  await rm(stagingDirectory, { recursive: true, force: true });
  await Promise.all(syncedFiles.map((syncedFile) => writeSyncedFile(stagingDirectory, syncedFile)));
  await rm(outputDirectory, { recursive: true, force: true });
  await rename(stagingDirectory, outputDirectory);
};

const writeSyncedFile = async (directory: string, syncedFile: SyncedFile): Promise<void> => {
  const filePath = join(directory, syncedFile.relativePath);

  await mkdir(dirname(filePath), { recursive: true });
  await Bun.write(filePath, syncedFile.content);
};
