import { InvalidBenchResultError } from './errors/invalid-bench-result.error.ts';
import { MarkdownTable } from './markdown-table.ts';
import type { ComparedRow } from './types/comparison.ts';
import type { MicroBenchResult, MicroBenchRow } from './types/result.ts';

/**
 * Lines up the benchmarks of two commits, each measured several times.
 *
 * Why: runners are noisy, so a row counts only when every run of the head got slower.
 */
export abstract class BenchComparison {
  private static readonly regressionRatio = 1.1;
  private static readonly minimumNs = 20;
  private static readonly percent = 100;
  private static readonly missing = '-';
  private static readonly regressionMark = 'slower';

  private static readonly columns = ['file', 'benchmark', 'base', 'head', 'change', ''];

  public static compare(base: MicroBenchResult[], head: MicroBenchResult[]): ComparedRow[] {
    const rows = new Map<string, ComparedRow>();

    // The head first, so that benchmarks only the base has come last
    for (const row of head.flatMap((result) => result.rows)) {
      BenchComparison.takeRow(rows, row).headNs.push(row.ns);
    }

    for (const row of base.flatMap((result) => result.rows)) {
      BenchComparison.takeRow(rows, row).baseNs.push(row.ns);
    }

    for (const row of rows.values()) row.regressed = BenchComparison.isRegressed(row);

    return [...rows.values()];
  }

  /** The fastest run of each side: noise only ever adds time. */
  public static formatMarkdown(rows: ComparedRow[]): string {
    return MarkdownTable.format(
      BenchComparison.columns,
      rows.map((row) => BenchComparison.formatCells(row)),
    );
  }

  /** Reads what main.ts --json wrote. */
  public static parse(text: string, path: string): MicroBenchResult {
    const value: unknown = JSON.parse(text);
    const isObject = typeof value === 'object' && value !== null;
    const rows = isObject && 'rows' in value ? value.rows : undefined;
    const overheads = isObject && 'overheads' in value ? value.overheads : undefined;
    const hasRows = Array.isArray(rows) && rows.every((row) => BenchComparison.isRow(row));

    if (!hasRows || !Array.isArray(overheads)) throw new InvalidBenchResultError(path);

    return { rows, overheads };
  }

  private static takeRow(
    rows: Map<string, ComparedRow>,
    { file, name }: MicroBenchRow,
  ): ComparedRow {
    const key = `${file}\n${name}`;
    const row = rows.get(key) ?? { file, name, baseNs: [], headNs: [], regressed: false };

    rows.set(key, row);

    return row;
  }

  private static isRegressed({ baseNs, headNs }: ComparedRow): boolean {
    if (baseNs.length === 0 || headNs.length === 0) return false;

    const slowestBase = Math.max(...baseNs);
    const fastestHead = Math.min(...headNs);

    // The size gate looks at both sides, so a free step that became expensive still counts
    if (Math.max(slowestBase, fastestHead) < BenchComparison.minimumNs) return false;

    return fastestHead > slowestBase * BenchComparison.regressionRatio;
  }

  private static formatCells({ file, name, baseNs, headNs, regressed }: ComparedRow): string[] {
    const { missing, percent, regressionMark } = BenchComparison;
    const base = Math.min(...baseNs);
    const head = Math.min(...headNs);
    const change = ((head - base) / base) * percent;

    return [
      file,
      name,
      Number.isFinite(base) ? base.toFixed(1) : missing,
      Number.isFinite(head) ? head.toFixed(1) : missing,
      Number.isFinite(change) ? `${change > 0 ? '+' : ''}${change.toFixed(0)}%` : missing,
      regressed ? regressionMark : '',
    ];
  }

  private static isRow(value: unknown): value is MicroBenchRow {
    const { hasField } = BenchComparison;

    return (
      hasField(value, 'file', 'string') &&
      hasField(value, 'name', 'string') &&
      hasField(value, 'ns', 'number')
    );
  }

  private static hasField(
    this: void,
    value: unknown,
    key: string,
    type: 'string' | 'number',
  ): boolean {
    // oxlint-disable-next-line valid-typeof -- the type name is one of the two literals above
    return typeof value === 'object' && value !== null && typeof Reflect.get(value, key) === type;
  }
}
