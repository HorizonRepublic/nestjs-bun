import { join } from 'node:path';

import { ConformanceBaseline } from './baseline.ts';
import { ConformanceConfig } from './config.ts';
import { JunitReport } from './junit-report.ts';
import { SuiteManifest } from './manifest.ts';
import { SuiteSync } from './sync.ts';
import type { SyncManifest } from './types/sync.ts';

// Arguments: [--report <JUnit XML of a run>] [--control] [--update]
// --control judges a run on NodeAdapter, which has to pass every case BunAdapter is credited with
const workspaceRoot = join(import.meta.dir, '../../..');

const {
  baselineAdapter,
  baselineFile,
  controlAdapter,
  defaultPlan,
  localReportFile,
  targetAdapterVariable,
} = ConformanceConfig;

const baselinePath = join(workspaceRoot, baselineFile);
const manifestPath = join(workspaceRoot, defaultPlan.outputDirectory, SuiteSync.manifestFile);
const manifest: SyncManifest = await Bun.file(manifestPath).json();
const isControl = process.argv.includes('--control');
const reportFlag = process.argv.indexOf('--report');
const givenReport = reportFlag === -1 ? undefined : process.argv[reportFlag + 1];

// The suite runs in a process of its own; its failures are what the baseline checks
const runSuite = async (adapter: string): Promise<string> => {
  const path = join(workspaceRoot, localReportFile);

  // An old report would be judged when the suite fails to start
  await Bun.$`rm -f ${path}`;

  await Bun.$`bunx nx run platform:conformance --output-style=static -- --reporter=junit --reporter-outfile=${path}`
    .cwd(workspaceRoot)
    .env({ ...process.env, [targetAdapterVariable]: adapter })
    .nothrow()
    .quiet();

  return path;
};

// New cases of Nest would go unseen in an old suite
const age = SuiteManifest.describeAge(manifest, defaultPlan.tag);

const readReport = async (path: string): Promise<string> => {
  const report = await Bun.file(path).text();

  // A file that fails to load has no case of its own, and would leave the baseline unseen
  const reported = JunitReport.listFiles(report);
  const silent = SuiteManifest.listSpecs(manifest).filter((spec) => !reported.has(spec));

  if (silent.length > 0) {
    console.error([...age, 'Spec files without a single case:'].join('\n'));
    console.error(silent.map((spec) => `  - ${spec}`).join('\n'));
    process.exit(1);
  }

  return report;
};

if (process.argv.includes('--update')) {
  const control = await readReport(await runSuite(controlAdapter));
  const report = await readReport(await runSuite(baselineAdapter));

  const baseline = ConformanceBaseline.build(
    manifest.tag,
    JunitReport.readPassingCases(report),
    JunitReport.readFailingCases(control),
  );

  await Bun.write(baselinePath, ConformanceBaseline.format(baseline));

  console.log(`Recorded ${baseline.passing.length} passing cases of nestjs/nest ${manifest.tag}.`);
} else {
  const report = await readReport(
    givenReport ?? (await runSuite(isControl ? controlAdapter : baselineAdapter)),
  );

  const baseline = ConformanceBaseline.parse(await Bun.file(baselinePath).text());
  const passing = JunitReport.readPassingCases(report);

  const problems = isControl
    ? ConformanceBaseline.describeControl(baseline, passing, JunitReport.readFailingCases(report))
    : ConformanceBaseline.describe(ConformanceBaseline.compare(baseline, passing));

  problems.unshift(...age);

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
