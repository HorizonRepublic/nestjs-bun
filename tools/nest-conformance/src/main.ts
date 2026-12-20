import { join } from 'node:path';

import { defaultSyncPlan } from './config.ts';
import { syncConformanceSuite } from './sync.ts';

const workspaceRoot = join(import.meta.dir, '../../..');
const releaseTag = /^v\d+\.\d+\.\d+(-[\w.]+)?$/;

// --tag overrides the installed Nest release, for trying an upstream tag before upgrading
const tagFlag = process.argv.indexOf('--tag');
const tag = tagFlag === -1 ? defaultSyncPlan.tag : process.argv[tagFlag + 1];

if (tag === undefined || !releaseTag.test(tag)) {
  throw new TypeError(`Pass a NestJS release tag such as ${defaultSyncPlan.tag} after --tag.`);
}

const outputDirectory = join(workspaceRoot, defaultSyncPlan.outputDirectory);
const manifest = await syncConformanceSuite({ ...defaultSyncPlan, tag, outputDirectory });

console.log(`Synced ${Object.keys(manifest.files).length} files of nestjs/nest ${manifest.tag}.`);
