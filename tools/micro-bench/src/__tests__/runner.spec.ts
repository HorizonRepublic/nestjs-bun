import { BenchFileFailedError } from '../errors/bench-file-failed.error.ts';
import { InvalidBenchOutputError } from '../errors/invalid-bench-output.error.ts';
import { MicroBench } from '../micro-bench.ts';
import { MicroBenchReport } from '../report.ts';
import { MicroBenchRunner } from '../runner.ts';
import { MitataOutput } from '../testing/mitata-output.ts';

const overhead = MicroBench.overheadName;

describe('MicroBenchRunner.run', () => {
  it('takes the measuring loop out of the medians', async () => {
    // Given
    const runFile = MitataOutput.fakeRunner({ parse: 100.5, tiny: 0.1, [overhead]: 0.5 });

    // When
    const result = await MicroBenchRunner.run(['/repo/bench/query.bench.ts'], runFile);

    // Then
    expect(result).toEqual({
      rows: [
        { file: 'query.bench.ts', name: 'parse', ns: 100 },
        { file: 'query.bench.ts', name: 'tiny', ns: 0 },
      ],
      overheads: [{ file: 'query.bench.ts', ns: 0.5 }],
    });
  });

  it('prints the rows and the subtracted loop cost', async () => {
    // Given
    const runFile = MitataOutput.fakeRunner({ parse: 125, [overhead]: 5 });

    // When
    const table = MicroBenchReport.formatMarkdown(
      await MicroBenchRunner.run(['query.bench.ts'], runFile),
    );

    // Then
    expect(table.split('\n')).toEqual([
      '| file | benchmark | ns |',
      '| --- | --- | --- |',
      '| query.bench.ts | parse | 120.0 |',
      '',
      'query.bench.ts: measuring loop subtracted, 5.0 ns',
    ]);
  });

  it('rejects a run without the measuring loop', async () => {
    const runFile = MitataOutput.fakeRunner({ parse: 1 });

    await expect(MicroBenchRunner.run(['query.bench.ts'], runFile)).rejects.toThrow(
      InvalidBenchOutputError,
    );
  });
});

describe('MicroBenchRunner.run on real bench files', () => {
  const fixtures = `${import.meta.dir}/../testing/fixtures`;
  const runTimeoutMs = 60_000;

  it(
    'runs a bench file with the measuring budget',
    async () => {
      // Given
      process.env[MicroBench.budgetVariable] = '7';

      // When
      try {
        const result = await MicroBenchRunner.run([`${fixtures}/budget.bench.ts`]);

        // Then
        expect(result.rows.map((row) => row.name)).toEqual(['budget 7']);
        expect(result.overheads[0]?.ns).toBeGreaterThan(0);
      } finally {
        delete process.env[MicroBench.budgetVariable];
      }
    },
    runTimeoutMs,
  );

  it(
    'fails with the output of a bench file that throws',
    async () => {
      const running = MicroBenchRunner.run([`${fixtures}/broken.bench.ts`]);

      await expect(running).rejects.toThrow(BenchFileFailedError);
      await expect(running).rejects.toThrow('broken on purpose');
    },
    runTimeoutMs,
  );
});
