import nestCorePackage from '@nestjs/core/package.json' with { type: 'json' };

import type { SyncPlan } from './types/sync.ts';

/**
 * The suite of the installed @nestjs/core release, so a Renovate update of Nest moves the
 * conformance suite with it.
 */
export const defaultSyncPlan: SyncPlan = {
  tag: `v${nestCorePackage.version}`,
  folders: ['integration/http-adapters', 'integration/_support/listen-on-loopback.ts'],
  outputDirectory: 'libs/platform/test/conformance',
};
