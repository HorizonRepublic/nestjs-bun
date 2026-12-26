import { BenchReport, BenchRunner } from '@repo/http-bench';
import type { BenchConfig } from '@repo/http-bench';

import { BenchSettings } from './bench-settings.ts';
import { benchCases } from './ecosystem/bench-cases.ts';
import type { BenchCase } from './ecosystem/types/bench-case.ts';
import { ListenAddressArgs } from './listen-address.ts';
import type { ListenAddress } from './types/listen-address.ts';

// Another port than that of bench.ts, so that a server left there is not measured
const listenAddress: ListenAddress = { host: '127.0.0.1', port: 4001 };
const adapters = ['bun', 'node', 'express'];
const baseline = 'express';
const packages = BenchSettings.readNames('PACKAGES', Object.keys(benchCases));

const createConfig = (name: string, { route, preload }: BenchCase): BenchConfig => ({
  ...listenAddress,
  workingDirectory: `${import.meta.dir}/..`,
  baseline,
  rounds: BenchSettings.readPositiveInteger('ROUNDS', 3),
  warmup: '2s',
  duration: BenchSettings.readWrkDuration('DURATION', '4s'),
  threads: 2,
  connections: 64,
  targets: adapters.map((adapter) => ({
    name: adapter,
    command: [
      'bun',
      ...(preload === undefined ? [] : ['--preload', preload]),
      'src/ecosystem-main.ts',
      adapter,
      name,
      ...ListenAddressArgs.format(listenAddress),
    ],
  })),
  routes: [{ name, ...route }],
});

const rows = [];

for (const [name, benchCase] of Object.entries(benchCases)) {
  if (!packages.includes(name)) continue;

  // oxlint-disable-next-line no-await-in-loop -- one at a time, or they would skew each other
  const samples = await BenchRunner.run(createConfig(name, benchCase));

  rows.push(...BenchReport.summarize(samples, baseline));
}

process.stdout.write(`${BenchReport.formatMarkdown(rows, baseline)}\n`);
