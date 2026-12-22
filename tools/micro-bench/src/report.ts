import { MarkdownTable } from './markdown-table.ts';
import type { MicroBenchResult } from './types/result.ts';

/** The micro benchmark table. */
export abstract class MicroBenchReport {
  private static readonly columns = ['file', 'benchmark', 'ns'];

  /** The table, then the measuring-loop cost that was subtracted from each file's rows. */
  public static formatMarkdown({ rows, overheads }: MicroBenchResult): string {
    const cells = rows.map(({ file, name, ns }) => [file, name, ns.toFixed(1)]);

    const notes = overheads.map(
      ({ file, ns }) => `${file}: measuring loop subtracted, ${ns.toFixed(1)} ns`,
    );

    return [MarkdownTable.format(MicroBenchReport.columns, cells), '', ...notes].join('\n');
  }
}
