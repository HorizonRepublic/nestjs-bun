import { InvalidBenchOutputError } from '../errors/invalid-bench-output.error.ts';
import { MitataReport } from '../mitata-report.ts';
import { MitataOutput } from '../testing/mitata-output.ts';

describe('MitataReport.readMedians', () => {
  it('reads the median of each benchmark by name', () => {
    // When
    const medians = MitataReport.readMedians(MitataOutput.build({ parse: 120.5, noop: 0.2 }));

    // Then
    expect(medians).toEqual(
      new Map([
        ['parse', 120.5],
        ['noop', 0.2],
      ]),
    );
  });

  it('skips what is printed before the report, braces included', () => {
    expect(
      MitataReport.readMedians(`logged { a: 1 }\n${MitataOutput.build({ parse: 1 })}`),
    ).toEqual(new Map([['parse', 1]]));
  });

  it.each([
    'no report at all',
    `\n${MitataReport.marker}\n{"benchmarks":"none"}`,
    `\n${MitataReport.marker}\n{"benchmarks":[{"alias":"parse","runs":[]}]}`,
    `\n${MitataReport.marker}\n{"benchmarks":[`,
    MitataOutput.buildFromEntries([
      ['parse', 1],
      ['parse', 2],
    ]),
  ])('rejects the output %s', (output) => {
    expect(() => MitataReport.readMedians(output)).toThrow(InvalidBenchOutputError);
  });

  it('is not fooled by a benchmark named like the marker', () => {
    expect(MitataReport.readMedians(MitataOutput.build({ [MitataReport.marker]: 3 }))).toEqual(
      new Map([[MitataReport.marker, 3]]),
    );
  });
});
