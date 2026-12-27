/** The few parts of Markdown that reports need. */
export abstract class Markdown {
  private static readonly divider = '---';

  public static formatTable(
    columns: readonly string[],
    rows: readonly (readonly string[])[],
  ): string {
    const divider = columns.map(() => Markdown.divider);

    return [columns, divider, ...rows].map((cells) => Markdown.formatRow(cells)).join('\n');
  }

  public static formatList(items: readonly string[]): string {
    return items.map((item) => `- ${item}`).join('\n');
  }

  private static formatRow(cells: readonly string[]): string {
    const escaped = cells.map((cell) => cell.replaceAll('|', '\\|').replaceAll('\n', ' '));

    return `| ${escaped.join(' | ')} |`;
  }
}
