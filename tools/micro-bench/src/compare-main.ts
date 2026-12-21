import { BenchComparison } from './comparison.ts';

// Args: <base.json> <head.json>; exit 1 on a regression
const [basePath = '', headPath = ''] = process.argv.slice(2);
const base = BenchComparison.parse(await Bun.file(basePath).text(), basePath);
const head = BenchComparison.parse(await Bun.file(headPath).text(), headPath);
const rows = BenchComparison.compare(base, head);

process.stdout.write(`${BenchComparison.formatMarkdown(rows)}\n`);
process.exitCode = rows.some((row) => row.regressed) ? 1 : 0;
