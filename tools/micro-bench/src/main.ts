import { join, resolve } from 'node:path';

import { Glob } from 'bun';

import { MissingJsonPathError } from './errors/missing-json-path.error.ts';
import { NoBenchFilesError } from './errors/no-bench-files.error.ts';
import { MicroBenchReport } from './report.ts';
import { MicroBenchRunner } from './runner.ts';

// Arguments: <folder with *.bench.ts files> [--json <file to write the result to>]
const folder = resolve(process.argv[2] ?? '.');
const jsonFlag = process.argv.indexOf('--json');
const jsonPath = jsonFlag === -1 ? undefined : process.argv[jsonFlag + 1];

// Checked first, so a typo fails before minutes of benchmarks
if (jsonFlag !== -1 && (jsonPath === undefined || jsonPath.startsWith('--'))) {
  throw new MissingJsonPathError();
}

const pattern = new Glob('*.bench.ts');
const files = [...pattern.scanSync(folder)].toSorted().map((name) => join(folder, name));

if (files.length === 0) throw new NoBenchFilesError(folder);

const result = await MicroBenchRunner.run(files);

if (jsonPath !== undefined) await Bun.write(jsonPath, JSON.stringify(result));

process.stdout.write(`${MicroBenchReport.formatMarkdown(result)}\n`);
