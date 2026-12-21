import { MarkdownTable } from '../markdown-table.ts';

describe('MarkdownTable.format', () => {
  it('escapes pipes and line breaks, so every row keeps its cells', () => {
    // When
    const sut = MarkdownTable.format(['name', 'ns'], [['parse | cached\nfast', '1.0']]);

    // Then
    expect(sut.split('\n')).toEqual([
      '| name | ns |',
      '| --- | --- |',
      '| parse \\| cached fast | 1.0 |',
    ]);
  });
});
