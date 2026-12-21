/** Markdown tables of the bench reports. */
export abstract class MarkdownTable {
  private static readonly dividerCell = '---';
  private static readonly pipe = /\|/g;
  private static readonly lineBreak = /\r?\n/g;

  public static format(columns: string[], rows: string[][]): string {
    const header = MarkdownTable.toRow(columns);
    const divider = MarkdownTable.toRow(columns.map(() => MarkdownTable.dividerCell));
    const lines = rows.map((cells) => MarkdownTable.toRow(cells));

    return [header, divider, ...lines].join('\n');
  }

  private static toRow(cells: string[]): string {
    return `| ${cells.map((cell) => MarkdownTable.escape(cell)).join(' | ')} |`;
  }

  // A pipe or a line break in a name would otherwise shift the cells of its row
  private static escape(cell: string): string {
    return cell.replace(MarkdownTable.pipe, '\\|').replace(MarkdownTable.lineBreak, ' ');
  }
}
