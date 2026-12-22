import { BenchComparison } from '../comparison.ts';
import { InvalidBenchResultError } from '../errors/invalid-bench-result.error.ts';
import type { MicroBenchResult } from '../types/result.ts';

const buildResult = (rows: Record<string, number>): MicroBenchResult => ({
  rows: Object.entries(rows).map(([name, ns]) => ({ file: 'query.bench.ts', name, ns })),
  overheads: [],
});

describe('BenchComparison', () => {
  it('flags a benchmark only when every run of the head is over 10% slower', () => {
    // Given
    const base = [
      buildResult({ parse: 100, split: 100, slice: 100, join: 100 }),
      buildResult({ parse: 100, split: 100, slice: 100, join: 120 }),
    ];

    const head = [
      buildResult({ parse: 109, split: 150, slice: 115, join: 125 }),
      buildResult({ parse: 109, split: 100, slice: 120, join: 125 }),
    ];

    // When
    const sut = BenchComparison.compare(base, head);

    // Then
    expect(sut.map((row) => [row.name, row.regressed])).toEqual([
      ['parse', false],
      ['split', false],
      ['slice', true],
      ['join', false],
    ]);
  });

  it.each([
    ['ignores a slowdown too small to measure on a shared runner', 5, 9, false],
    ['flags a free step that became expensive', 0, 500, true],
  ])('%s', (_case, base, head, expected) => {
    // When
    const sut = BenchComparison.compare(
      [buildResult({ tiny: base })],
      [buildResult({ tiny: head })],
    );

    // Then
    expect(sut[0]?.regressed).toBe(expected);
  });

  it('prints the fastest runs, their change, and benchmarks only one side has', () => {
    // Given
    const rows = BenchComparison.compare(
      [buildResult({ parse: 100, gone: 50 }), buildResult({ parse: 105, gone: 55 })],
      [buildResult({ parse: 130, added: 40 }), buildResult({ parse: 120, added: 45 })],
    );

    // When
    const sut = BenchComparison.formatMarkdown(rows);

    // Then
    expect(sut.split('\n')).toEqual([
      '| file | benchmark | base | head | change |  |',
      '| --- | --- | --- | --- | --- | --- |',
      '| query.bench.ts | parse | 100.0 | 120.0 | +20% | slower |',
      '| query.bench.ts | added | - | 40.0 | - |  |',
      '| query.bench.ts | gone | 50.0 | - | - |  |',
    ]);
  });

  it('reads back a saved result', () => {
    // Given
    const saved = buildResult({ parse: 1 });

    // When
    const sut = BenchComparison.parse(JSON.stringify(saved), 'head-1.json');

    // Then
    expect(sut).toEqual(saved);
  });

  it('rejects a saved result with an invalid row', () => {
    expect(() => BenchComparison.parse('{"rows":[{}],"overheads":[]}', 'head-1.json')).toThrow(
      InvalidBenchResultError,
    );
  });
});
