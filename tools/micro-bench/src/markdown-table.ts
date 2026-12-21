/** Markdown tables of the bench reports. */
export abstract class MarkdownTable {
  private static readonly dividerCell = '---';

  public static format(columns: string[], rows: string[][]): string {
    const header = MarkdownTable.toRow(columns);
    const divider = MarkdownTable.toRow(columns.map(() => MarkdownTable.dividerCell));
    const lines = rows.map((cells) => MarkdownTable.toRow(cells));

    return [header, divider, ...lines].join('\n');
  }

  private static toRow(cells: string[]): string {
    return `| ${cells.join(' | ')} |`;
  }
}
