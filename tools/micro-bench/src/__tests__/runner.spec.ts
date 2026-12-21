import { BenchFileFailedError } from '../errors/bench-file-failed.error.ts';
import { InvalidBenchOutputError } from '../errors/invalid-bench-output.error.ts';
import { MicroBench } from '../micro-bench.ts';
import { MicroBenchReport } from '../report.ts';
import { MicroBenchRunner } from '../runner.ts';
import { MitataOutput } from '../testing/mitata-output.ts';

const overhead = MicroBench.overheadName;

describe('MicroBenchRunner.run', () => {
  it('lines up JIT and AOT medians and takes the measuring loop out of them', async () => {
    // Given
    const runFile = MitataOutput.fakeRunner(
      { parse: 100.5, tiny: 0.1, [overhead]: 0.5 },
      { parse: 110, tiny: 3, [overhead]: 5 },
    );

    // When
    const result = await MicroBenchRunner.run(['/repo/bench/query.bench.ts'], runFile);

    // Then
    expect(result).toEqual({
      rows: [
        { file: 'query.bench.ts', name: 'parse', jitNs: 100, aotNs: 105 },
        { file: 'query.bench.ts', name: 'tiny', jitNs: 0, aotNs: 0 },
      ],
      overheads: [{ file: 'query.bench.ts', jitNs: 0.5, aotNs: 5 }],
    });
  });

  it('prints the rows and the subtracted loop cost', async () => {
    // Given
    const runFile = MitataOutput.fakeRunner(
      { parse: 100, tiny: 0, [overhead]: 0 },
      { parse: 125, tiny: 5, [overhead]: 5 },
    );

    // When
    const table = MicroBenchReport.formatMarkdown(
      await MicroBenchRunner.run(['query.bench.ts'], runFile),
    );

    // Then
    expect(table.split('\n')).toEqual([
      '| file | benchmark | JIT ns | AOT ns | AOT / JIT |',
      '| --- | --- | --- | --- | --- |',
      '| query.bench.ts | parse | 100.0 | 120.0 | 1.20 |',
      '| query.bench.ts | tiny | 0.0 | 0.0 | n/a |',
      '',
      'query.bench.ts: measuring loop subtracted, JIT 0.0 ns, AOT 5.0 ns',
    ]);
  });

  it.each([
    ['the measuring loop is missing', { parse: 1 }, { parse: 1, [overhead]: 0 }],
    [
      'the modes report different benchmarks',
      { parse: 1, [overhead]: 0 },
      { other: 1, [overhead]: 0 },
    ],
  ])('rejects a run where %s', async (_case, jit, aot) => {
    const runFile = MitataOutput.fakeRunner(jit, aot);

    await expect(MicroBenchRunner.run(['query.bench.ts'], runFile)).rejects.toThrow(
      InvalidBenchOutputError,
    );
  });
});

describe('MicroBenchRunner.run on real bench files', () => {
  const fixtures = `${import.meta.dir}/../testing/fixtures`;
  const buildTimeoutMs = 120_000;

  it(
    'runs a bench file under the JIT and as an AOT executable',
    async () => {
      // When
      const result = await MicroBenchRunner.run([`${fixtures}/tiny.bench.ts`]);

      // Then
      expect(result.rows.map((row) => row.name)).toEqual(['add']);
      expect(result.rows[0]?.aotNs).toBeGreaterThanOrEqual(0);
      expect(result.overheads[0]?.aotNs).toBeGreaterThan(0);
    },
    buildTimeoutMs,
  );

  it(
    'passes the measuring budget to the JIT run and the AOT executable',
    async () => {
      // Given
      process.env[MicroBench.budgetVariable] = '7';

      // When
      try {
        const result = await MicroBenchRunner.run([`${fixtures}/budget.bench.ts`]);

        // Then
        expect(result.rows.map((row) => row.name)).toEqual(['budget 7']);
      } finally {
        delete process.env[MicroBench.budgetVariable];
      }
    },
    buildTimeoutMs,
  );

  it(
    'fails with the step and output of a bench file that throws',
    async () => {
      await expect(MicroBenchRunner.run([`${fixtures}/broken.bench.ts`])).rejects.toThrow(
        BenchFileFailedError,
      );
    },
    buildTimeoutMs,
  );
});
