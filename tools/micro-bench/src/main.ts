import { join, resolve } from 'node:path';

import { Glob } from 'bun';

import { CliOptions } from './cli-options.ts';
import { NoBenchFilesError } from './errors/no-bench-files.error.ts';
import { MicroBench } from './micro-bench.ts';
import { MicroBenchReport } from './report.ts';
import { MicroBenchRunner } from './runner.ts';

// Args: <folder> [--json <file>] [--filter <text in file names>] [--budget <ms per benchmark>]
const folder = resolve(process.argv[2] ?? '.');
const jsonPath = CliOptions.read(process.argv, '--json', 'results/head.json');
const filter = CliOptions.read(process.argv, '--filter', 'router');
const budget = CliOptions.readPositiveNumber(process.argv, '--budget', '100');

// Bench files read it at start, both under the JIT and as AOT executables
if (budget !== undefined) process.env[MicroBench.budgetVariable] = String(budget);

const pattern = new Glob('*.bench.ts');

const files = [...pattern.scanSync(folder)]
  .filter((name) => filter === undefined || name.includes(filter))
  .toSorted()
  .map((name) => join(folder, name));

if (files.length === 0) throw new NoBenchFilesError(folder);

const result = await MicroBenchRunner.run(files);

if (jsonPath !== undefined) await Bun.write(jsonPath, JSON.stringify(result));

process.stdout.write(`${MicroBenchReport.formatMarkdown(result)}\n`);
