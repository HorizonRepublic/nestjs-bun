import { InvalidBenchmarkError } from '../src/site/errors/invalid-benchmark.error.ts';
import { LabFile } from '../src/site/lab-file.ts';

// Takes the numbers of a run into the site: `bun tools/benchmark.ts <result.json> [--sample]`

const [path, mode] = Bun.argv.slice(2);

if (path === undefined) throw new InvalidBenchmarkError('Name the result file of a run');

const result: unknown = await Bun.file(path).json();
const data = LabFile.condense(result, mode === '--sample');
const target = new URL('../src/data/benchmark.json', import.meta.url);

await Bun.write(target, `${JSON.stringify(data, null, 1)}\n`);
console.log(`${data.scenarios.length} scenarios, ${data.rounds} rounds, ${data.startedAt}`);
