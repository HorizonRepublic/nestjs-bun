import { mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { buildManifest } from './manifest.ts';
import { transformFile } from './transform.ts';
import type { SyncManifest, SyncPlan, UpstreamFile } from './types/sync.ts';
import { fetchUpstreamFiles, fetchUpstreamLicense } from './upstream.ts';

const workspaceRoot = join(import.meta.dir, '../../..');

/** Copies the planned upstream folders, patched for the harness, with a license and a manifest. */
export const syncConformanceSuite = async (plan: SyncPlan): Promise<SyncManifest> => {
  const [files, license] = await Promise.all([
    fetchUpstreamFiles(plan),
    fetchUpstreamLicense(plan.tag),
  ]);

  const outputDirectory = join(workspaceRoot, plan.outputDirectory);

  await rm(outputDirectory, { recursive: true, force: true });

  await Promise.all(
    files.map((upstreamFile) => writeSyncedFile(outputDirectory, upstreamFile, plan.tag)),
  );

  const manifest = buildManifest(plan.tag, files);

  await Bun.write(join(outputDirectory, 'LICENSE'), license);
  await Bun.write(join(outputDirectory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

  return manifest;
};

const writeSyncedFile = async (
  outputDirectory: string,
  upstreamFile: UpstreamFile,
  tag: string,
): Promise<void> => {
  const localPath = join(outputDirectory, upstreamFile.path.replace(/^integration\//, ''));

  await mkdir(dirname(localPath), { recursive: true });
  await Bun.write(localPath, transformFile(upstreamFile, tag));
};
