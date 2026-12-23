import { ConformanceBaseline } from '../baseline.ts';
import { InvalidBaselineError } from '../errors/invalid-baseline.error.ts';

const baseline = ConformanceBaseline.build('v1.2.3', ['b', 'a'], ['x']);

describe('ConformanceBaseline', () => {
  it('builds a sorted list without duplicates', () => {
    expect(ConformanceBaseline.build('v1.2.3', ['b', 'a', 'b'], ['y', 'x'])).toEqual({
      tag: 'v1.2.3',
      passing: ['a', 'b'],
      failingOnControl: ['x', 'y'],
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

  it('agrees with a control that passes the baseline and fails the listed cases', () => {
    expect(ConformanceBaseline.describeControl(baseline, ['a', 'b', 'c'], ['x'])).toEqual([]);
  });

  it('reports a counted case that fails on the control, and a failure nobody listed', () => {
    expect(ConformanceBaseline.describeControl(baseline, ['a'], ['b', 'x', 'z'])).toEqual([
      'Counted for BunAdapter, but fails on the control: b',
      'Fails on the control, and is not listed as such: b',
      'Fails on the control, and is not listed as such: z',
    ]);
  });

  it('reads back what it writes', () => {
    expect(ConformanceBaseline.parse(ConformanceBaseline.format(baseline))).toEqual(baseline);
  });

  it.each(['{}', '{"tag":"v1","passing":[1]}', '{"tag":"v1","passing":[]}', '[]'])(
    'rejects the baseline %s',
    (text) => {
      expect(() => ConformanceBaseline.parse(text)).toThrow(InvalidBaselineError);
    },
  );
});
