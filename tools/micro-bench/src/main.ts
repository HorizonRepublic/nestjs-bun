import { join, resolve } from 'node:path';

import { Glob } from 'bun';

import { NoBenchFilesError } from './errors/no-bench-files.error.ts';
import { MicroBenchReport } from './report.ts';
import { MicroBenchRunner } from './runner.ts';

// Arguments: <folder with *.bench.ts files>
const folder = resolve(process.argv[2] ?? '.');
const pattern = new Glob('*.bench.ts');
const files = [...pattern.scanSync(folder)].toSorted().map((name) => join(folder, name));

if (files.length === 0) throw new NoBenchFilesError(folder);

const result = await MicroBenchRunner.run(files);

process.stdout.write(`${MicroBenchReport.formatMarkdown(result)}\n`);
