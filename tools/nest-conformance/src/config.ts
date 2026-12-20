import nestCorePackage from '@nestjs/core/package.json' with { type: 'json' };

import type { SyncPlan } from './types/sync.ts';

/** Where the conformance suite comes from and where its synced copy goes. */
export abstract class ConformanceConfig {
  /** Environment variable that picks the adapter the synced suite runs: "bun" (default) or "node". */
  public static readonly targetAdapterVariable = 'NEST_CONFORMANCE_ADAPTER';

  /** Where upstream files come from. */
  public static readonly upstream = {
    repository: 'nestjs/nest',
    apiOrigin: 'https://api.github.com',
    rawOrigin: 'https://raw.githubusercontent.com',
    suiteRoot: 'integration',
  };

  /** The suite of the installed @nestjs/core release, so a Renovate update of Nest moves it too. */
  public static readonly defaultPlan: SyncPlan = {
    tag: `v${nestCorePackage.version}`,
    folders: [
      `${ConformanceConfig.upstream.suiteRoot}/http-adapters`,
      `${ConformanceConfig.upstream.suiteRoot}/_support/listen-on-loopback.ts`,
    ],
    outputDirectory: 'libs/platform/test/conformance',
  };

  /** The adapter the baseline tracks. */
  public static readonly baselineAdapter = 'bun';

  /** Cases BunAdapter passes; a case that stops passing fails the build. */
  public static readonly baselineFile = 'libs/platform/test/conformance-baseline.json';

  /** Where a local baseline run writes the suite's JUnit report. */
  public static readonly localReportFile = 'node_modules/.cache/conformance/bun.xml';
}
