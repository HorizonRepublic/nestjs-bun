import { BenchComparison } from '../comparison.ts';
import { InvalidBenchResultError } from '../errors/invalid-bench-result.error.ts';
import type { MicroBenchResult } from '../types/result.ts';

const buildResult = (rows: [string, number, number][]): MicroBenchResult => ({
  rows: rows.map(([name, jitNs, aotNs]) => ({ file: 'query.bench.ts', name, jitNs, aotNs })),
  overheads: [],
});

describe('BenchComparison', () => {
  it('flags a benchmark only when both modes got more than 10% slower', () => {
    // Given
    const base = buildResult([
      ['parse', 100, 100],
      ['split', 100, 100],
      ['slice', 100, 100],
    ]);

    const head = buildResult([
      ['parse', 105, 109],
      ['split', 100, 115],
      ['slice', 115, 120],
    ]);

    // When
    const sut = BenchComparison.compare(base, head);

    // Then
    expect(sut.map((row) => [row.name, row.regressed])).toEqual([
      ['parse', false],
      ['split', false],
      ['slice', true],
    ]);
  });

  it('ignores slowdowns of steps too cheap to measure on a shared runner', () => {
    // When
    const sut = BenchComparison.compare(
      buildResult([['tiny', 5, 5]]),
      buildResult([['tiny', 9, 9]]),
    );

    // Then
    expect(sut[0]?.regressed).toBe(false);
  });

  it('flags a free step that became expensive', () => {
    // When
    const sut = BenchComparison.compare(
      buildResult([['tiny', 0, 5]]),
      buildResult([['tiny', 500, 500]]),
    );

    // Then
    expect(sut[0]?.regressed).toBe(true);
  });

  it('lists benchmarks that only one side has', () => {
    // Given
    const rows = BenchComparison.compare(
      buildResult([['gone', 50, 50]]),
      buildResult([['new', 40, 40]]),
    );

    // When
    const sut = BenchComparison.formatMarkdown(rows);

    // Then
    expect(sut.split('\n').slice(2)).toEqual([
      '| query.bench.ts | new | - | 40.0 | - | - | 40.0 | - |  |',
      '| query.bench.ts | gone | 50.0 | - | - | 50.0 | - | - |  |',
    ]);
  });

  it('prints the change of each mode and marks regressions', () => {
    // Given
    const rows = BenchComparison.compare(
      buildResult([['parse', 100, 50]]),
      buildResult([['parse', 120, 60]]),
    );

    // When
    const sut = BenchComparison.formatMarkdown(rows);

    // Then
    expect(sut.split('\n')).toEqual([
      '| file | benchmark | JIT base | JIT PR | JIT change | AOT base | AOT PR | AOT change |  |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      '| query.bench.ts | parse | 100.0 | 120.0 | +20% | 50.0 | 60.0 | +20% | slower |',
    ]);
  });

  it('reads back a saved result', () => {
    // Given
    const saved = buildResult([['parse', 1, 2]]);

    // When
    const sut = BenchComparison.parse(JSON.stringify(saved), 'head.json');

    // Then
    expect(sut).toEqual(saved);
  });

  it('rejects a saved result with an invalid row', () => {
    expect(() => BenchComparison.parse('{"rows":[{}],"overheads":[]}', 'head.json')).toThrow(
      InvalidBenchResultError,
    );
  });
});
