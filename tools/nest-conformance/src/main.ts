import { join } from 'node:path';

import { ConformanceConfig } from './config.ts';
import { SuiteSync } from './sync.ts';

const workspaceRoot = join(import.meta.dir, '../../..');
const releaseTag = /^v\d+\.\d+\.\d+(-[\w.]+)?$/;

// --tag overrides the installed Nest release, for trying an upstream tag before upgrading
const { defaultPlan } = ConformanceConfig;
const tagFlag = process.argv.indexOf('--tag');
const tag = tagFlag === -1 ? defaultPlan.tag : process.argv[tagFlag + 1];

if (tag === undefined || !releaseTag.test(tag)) {
  throw new TypeError(`Pass a NestJS release tag such as ${defaultPlan.tag} after --tag.`);
}

const outputDirectory = join(workspaceRoot, defaultPlan.outputDirectory);
const manifest = await SuiteSync.run({ ...defaultPlan, tag, outputDirectory });

console.log(`Synced ${Object.keys(manifest.files).length} files of nestjs/nest ${manifest.tag}.`);
