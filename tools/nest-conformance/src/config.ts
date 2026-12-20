import nestCorePackage from '@nestjs/core/package.json' with { type: 'json' };

import type { SyncPlan } from './types/sync.ts';

/** Environment variable that picks the adapter the synced suite runs: "bun" (default) or "node". */
export const targetAdapterVariable = 'NEST_CONFORMANCE_ADAPTER';

/** Where upstream files come from. */
export const upstreamSource = {
  repository: 'nestjs/nest',
  apiOrigin: 'https://api.github.com',
  rawOrigin: 'https://raw.githubusercontent.com',
  suiteRoot: 'integration',
};

/** The suite of the installed @nestjs/core release, so a Renovate update of Nest moves it too. */
export const defaultSyncPlan: SyncPlan = {
  tag: `v${nestCorePackage.version}`,
  folders: [
    `${upstreamSource.suiteRoot}/http-adapters`,
    `${upstreamSource.suiteRoot}/_support/listen-on-loopback.ts`,
  ],
  outputDirectory: 'libs/platform/test/conformance',
};
