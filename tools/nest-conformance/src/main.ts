import { defaultSyncPlan } from './config.ts';
import { syncConformanceSuite } from './sync.ts';

// --tag overrides the installed Nest release, for trying an upstream tag before upgrading
const tagFlag = process.argv.indexOf('--tag');
const tag = (tagFlag === -1 ? undefined : process.argv[tagFlag + 1]) ?? defaultSyncPlan.tag;

const manifest = await syncConformanceSuite({ ...defaultSyncPlan, tag });

console.log(`Synced ${Object.keys(manifest.files).length} files of nestjs/nest ${manifest.tag}.`);
