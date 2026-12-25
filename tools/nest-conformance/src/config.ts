import { join } from 'node:path';

import type { SyncPlan } from './types/sync.ts';

// The one the suite runs on, which may differ from that of this tool
const platformRoot = join(import.meta.dir, '../../../libs/platform');

const nestCorePackage: { version: string } = await Bun.file(
  Bun.resolveSync('@nestjs/core/package.json', platformRoot),
).json();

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
      '_support/listen-on-loopback.ts',
      'cookies',
      'cors',
      'file-upload',
      'graceful-shutdown',
      'hello-world',
      'http-adapters',
      'microservices/src/tcp-tls',
      'nest-application',
      'query-method',
      'route-conflict',
      'security',
      'send-files',
      'versioning',
    ].map((folder) => `${ConformanceConfig.upstream.suiteRoot}/${folder}`),

    // Specs of FastifyAdapter alone, and of an option given to express()
    skipped: /\/[\w-]*(?:fastify|strict-routing|all-method-versioning)[\w-]*\.spec\.ts$/,
    outputDirectory: 'libs/platform/test/conformance',
  };

  /** The adapter the baseline tracks. */
  public static readonly baselineAdapter = 'bun';

  /** The adapter that tells which cases are not about Express or Fastify. */
  public static readonly controlAdapter = 'node';

  /** Cases BunAdapter passes; a case that stops passing fails the build. */
  public static readonly baselineFile = 'libs/platform/test/conformance-baseline.json';

  /** Cases that fail now and then on any adapter: this one listens again on a port just closed. */
  public static readonly unstable: RegExp = /get-url\/.*should be able to get the IPv4 address/;

  /** Where a local baseline run writes the suite's JUnit report. */
  public static readonly localReportFile = 'node_modules/.cache/conformance/bun.xml';
}
