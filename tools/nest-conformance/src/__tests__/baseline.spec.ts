import { ConformanceBaseline } from '../baseline.ts';
import { InvalidBaselineError } from '../errors/invalid-baseline.error.ts';

const baseline = ConformanceBaseline.build('v1.2.3', ['b', 'a']);

describe('ConformanceBaseline', () => {
  it('builds a sorted list without duplicates', () => {
    expect(ConformanceBaseline.build('v1.2.3', ['b', 'a', 'b'])).toEqual({
      tag: 'v1.2.3',
      passing: ['a', 'b'],
    });
  });

  it('finds nothing to report when the run passes exactly the baseline', () => {
    // When
    const diff = ConformanceBaseline.compare(baseline, ['a', 'b']);

    // Then
    expect(diff).toEqual({ regressed: [], newlyPassing: [] });
    expect(ConformanceBaseline.describe(diff)).toEqual([]);
  });

  it('reports cases that stopped passing and cases that pass for the first time', () => {
    // When
    const diff = ConformanceBaseline.compare(baseline, ['c', 'a']);

    // Then
    expect(diff).toEqual({ regressed: ['b'], newlyPassing: ['c'] });

    expect(ConformanceBaseline.describe(diff)).toEqual([
      'Cases that passed before and fail now:',
      '  - b',
      'Cases that pass now; record them with `bunx nx run nest-conformance:baseline:update`:',
      '  + c',
    ]);
  });

  it('reads back what it writes', () => {
    expect(ConformanceBaseline.parse(ConformanceBaseline.format(baseline))).toEqual(baseline);
  });

  it.each(['{}', '{"tag":"v1","passing":[1]}', '[]'])('rejects the baseline %s', (text) => {
    expect(() => ConformanceBaseline.parse(text)).toThrow(InvalidBaselineError);
  });
});
