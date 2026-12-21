import { InvalidBenchResultError } from './errors/invalid-bench-result.error.ts';
import { MarkdownTable } from './markdown-table.ts';
import type { ComparedRow } from './types/comparison.ts';
import type { MicroBenchResult, MicroBenchRow } from './types/result.ts';

/** Lines up the benchmarks of the base branch and of a pull request. */
export abstract class BenchComparison {
  // Runners are noisy: a row counts only when both modes got clearly slower
  private static readonly regressionRatio = 1.1;
  private static readonly minimumNs = 20;
  private static readonly percent = 100;
  private static readonly missing = '-';
  private static readonly regressionMark = 'slower';

  private static readonly columns = [
    'file',
    'benchmark',
    'JIT base',
    'JIT PR',
    'JIT change',
    'AOT base',
    'AOT PR',
    'AOT change',
    '',
  ];

  public static compare(base: MicroBenchResult, head: MicroBenchResult): ComparedRow[] {
    const { buildKey, pair } = BenchComparison;
    const baseRows = new Map(base.rows.map((row) => [buildKey(row), row]));
    const headKeys = new Set(head.rows.map((row) => buildKey(row)));
    const compared = head.rows.map((row) => pair(baseRows.get(buildKey(row)), row));

    const gone = base.rows
      .filter((row) => !headKeys.has(buildKey(row)))
      .map((row) => pair(row, undefined));

    return [...compared, ...gone];
  }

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

  private static buildKey(this: void, row: MicroBenchRow): string {
    return `${row.file}\n${row.name}`;
  }

  private static pair(
    this: void,
    base: MicroBenchRow | undefined,
    head: MicroBenchRow | undefined,
  ): ComparedRow {
    const { file, name } = head ?? base ?? { file: '', name: '' };

    return {
      file,
      name,
      baseJitNs: base?.jitNs,
      headJitNs: head?.jitNs,
      baseAotNs: base?.aotNs,
      headAotNs: head?.aotNs,
      regressed: BenchComparison.isRegressed(base, head),
    };
  }

  private static isRegressed(
    base: MicroBenchRow | undefined,
    head: MicroBenchRow | undefined,
  ): boolean {
    if (base === undefined || head === undefined) return false;

    return (
      BenchComparison.isSlower(base.jitNs, head.jitNs) &&
      BenchComparison.isSlower(base.aotNs, head.aotNs)
    );
  }

  // The size gate looks at both sides, so a free step that became expensive still counts
  private static isSlower(base: number, head: number): boolean {
    if (Math.max(base, head) < BenchComparison.minimumNs) return false;

    return head > base * BenchComparison.regressionRatio;
  }

  private static formatCells(row: ComparedRow): string[] {
    const { formatNs, formatChange } = BenchComparison;

    return [
      row.file,
      row.name,
      formatNs(row.baseJitNs),
      formatNs(row.headJitNs),
      formatChange(row.baseJitNs, row.headJitNs),
      formatNs(row.baseAotNs),
      formatNs(row.headAotNs),
      formatChange(row.baseAotNs, row.headAotNs),
      row.regressed ? BenchComparison.regressionMark : '',
    ];
  }

  private static formatNs(this: void, ns: number | undefined): string {
    return ns === undefined ? BenchComparison.missing : ns.toFixed(1);
  }

  private static formatChange(
    this: void,
    base: number | undefined,
    head: number | undefined,
  ): string {
    if (base === undefined || head === undefined || base === 0) return BenchComparison.missing;

    const change = ((head - base) / base) * BenchComparison.percent;

    return `${change > 0 ? '+' : ''}${change.toFixed(0)}%`;
  }

  private static isRow(value: unknown): value is MicroBenchRow {
    const { hasField } = BenchComparison;

    return (
      hasField(value, 'file', 'string') &&
      hasField(value, 'name', 'string') &&
      hasField(value, 'jitNs', 'number') &&
      hasField(value, 'aotNs', 'number')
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
