import { Glob } from 'bun';

import { BenchComparison } from './comparison.ts';
import { InvalidBenchResultError } from './errors/invalid-bench-result.error.ts';
import type { MicroBenchResult } from './types/result.ts';

// Args: <folder with base-*.json and head-*.json>; exit 1 on a regression
const folder = process.argv[2] ?? '.';

const readAll = async (pattern: string): Promise<MicroBenchResult[]> => {
  const paths = [...new Glob(pattern).scanSync({ cwd: folder, absolute: true })];

  if (paths.length === 0) throw new InvalidBenchResultError(`${folder}/${pattern}`);

  return Promise.all(
    paths.map(async (path) => BenchComparison.parse(await Bun.file(path).text(), path)),
  );
};

const rows = BenchComparison.compare(await readAll('base-*.json'), await readAll('head-*.json'));

process.stdout.write(`${BenchComparison.formatMarkdown(rows)}\n`);
process.exitCode = rows.some((row) => row.regressed) ? 1 : 0;
