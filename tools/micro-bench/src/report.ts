import type { MeasuringOverhead, MicroBenchResult, MicroBenchRow } from './types/result.ts';

/** The micro benchmark table. */
export abstract class MicroBenchReport {
  private static readonly columns = ['file', 'benchmark', 'JIT ns', 'AOT ns', 'AOT / JIT'];
  private static readonly dividerCell = '---';
  private static readonly noRatio = 'n/a';

  /** The table, then the measuring-loop cost that was subtracted from each file's rows. */
  public static formatMarkdown(result: MicroBenchResult): string {
    const { columns, dividerCell } = MicroBenchReport;
    const header = MicroBenchReport.toMarkdownRow(columns);
    const divider = MicroBenchReport.toMarkdownRow(columns.map(() => dividerCell));

    const lines = result.rows.map((row) =>
      MicroBenchReport.toMarkdownRow(MicroBenchReport.formatCells(row)),
    );

    const notes = result.overheads.map((overhead) => MicroBenchReport.formatOverhead(overhead));

    return [header, divider, ...lines, '', ...notes].join('\n');
  }

  private static formatOverhead(overhead: MeasuringOverhead): string {
    const jit = overhead.jitNs.toFixed(1);
    const aot = overhead.aotNs.toFixed(1);

    return `${overhead.file}: measuring loop subtracted, JIT ${jit} ns, AOT ${aot} ns`;
  }

  private static formatCells(row: MicroBenchRow): string[] {
    return [
      row.file,
      row.name,
      row.jitNs.toFixed(1),
      row.aotNs.toFixed(1),
      MicroBenchReport.formatRatio(row),
    ];
  }

  // A row at the loop cost has no time of its own to compare
  private static formatRatio(row: MicroBenchRow): string {
    return row.jitNs > 0 ? (row.aotNs / row.jitNs).toFixed(2) : MicroBenchReport.noRatio;
  }

  private static toMarkdownRow(cells: string[]): string {
    return `| ${cells.join(' | ')} |`;
  }
}
