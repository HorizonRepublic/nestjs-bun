import { join } from 'node:path';

import { ConformanceBaseline } from './baseline.ts';
import { ConformanceConfig } from './config.ts';
import { JunitReport } from './junit-report.ts';
import { SuiteManifest } from './manifest.ts';
import { SuiteSync } from './sync.ts';
import type { SyncManifest } from './types/sync.ts';

// Arguments: [--report <JUnit XML of a run>] [--update] [--control]
// --control takes a run on NodeAdapter, which has to pass every case BunAdapter is credited with
const workspaceRoot = join(import.meta.dir, '../../..');

const { baselineAdapter, baselineFile, defaultPlan, localReportFile, targetAdapterVariable } =
  ConformanceConfig;

const baselinePath = join(workspaceRoot, baselineFile);
const reportFlag = process.argv.indexOf('--report');
const givenReport = reportFlag === -1 ? undefined : process.argv[reportFlag + 1];
const reportPath = givenReport ?? join(workspaceRoot, localReportFile);

// Without a report, run the suite on BunAdapter here; its failures are what the baseline checks
if (givenReport === undefined) {
  // An old report would be judged when the suite fails to start
  await Bun.$`rm -f ${reportPath}`;

  await Bun.$`bunx nx run platform:conformance --output-style=static -- --reporter=junit --reporter-outfile=${reportPath}`
    .cwd(workspaceRoot)
    .env({ ...process.env, [targetAdapterVariable]: baselineAdapter })
    .nothrow()
    .quiet();
}

const report = await Bun.file(reportPath).text();
const passing = JunitReport.readPassingCases(report);
const manifestPath = join(workspaceRoot, defaultPlan.outputDirectory, SuiteSync.manifestFile);
const manifest: SyncManifest = await Bun.file(manifestPath).json();

// A file that fails to load reports nothing, and its cases would leave the baseline unseen
const reported = JunitReport.listFiles(report);
const silent = SuiteManifest.listSpecs(manifest).filter((path) => !reported.has(path));

if (silent.length > 0) {
  console.error(['Spec files without a single case:', ...silent].join('\n  - '));
  process.exit(1);
}

if (process.argv.includes('--update')) {
  await Bun.write(
    baselinePath,
    ConformanceBaseline.format(ConformanceBaseline.build(manifest.tag, passing)),
  );

  console.log(`Recorded ${passing.length} passing cases of nestjs/nest ${manifest.tag}.`);
} else {
  const baseline = ConformanceBaseline.parse(await Bun.file(baselinePath).text());
  const diff = ConformanceBaseline.compare(baseline, passing);
  const isControl = process.argv.includes('--control');
  const problems = ConformanceBaseline.describe(isControl ? { ...diff, newlyPassing: [] } : diff);

  if (baseline.tag !== manifest.tag) {
    problems.unshift(
      `The baseline is for ${baseline.tag} but the suite is ${manifest.tag}; update it.`,
    );
  }

  console.log(
    problems.length === 0
      ? `All ${baseline.passing.length} baseline cases pass.`
      : problems.join('\n'),
  );

  process.exitCode = problems.length === 0 ? 0 : 1;
}
