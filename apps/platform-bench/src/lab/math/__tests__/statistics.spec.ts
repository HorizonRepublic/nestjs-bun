import { Statistics } from '../statistics.ts';

const givenRange = (min: number, max: number): ReturnType<typeof Statistics.summarize> =>
  Statistics.summarize([min, max]);

describe('Statistics.calculateMedian', () => {
  it.each([
    [[3, 1, 2], 2],
    [[4, 1, 3, 2], 2.5],
    [[7], 7],
  ])('finds the middle of %j', (values, median) => {
    expect(Statistics.calculateMedian(values)).toBe(median);
  });

  it('has no middle of nothing', () => {
    expect(Statistics.calculateMedian([])).toBeNaN();
  });
});

describe('Statistics.overlap', () => {
  it.each([
    [1, 3, 2, 4, true],
    [1, 4, 2, 3, true],
    [1, 2, 2, 3, true],
    [1, 2, 3, 4, false],
    [3, 4, 1, 2, false],
  ])('of %d-%d and %d-%d is %j', (min, max, otherMin, otherMax, expected) => {
    expect(Statistics.overlap(givenRange(min, max), givenRange(otherMin, otherMax))).toBe(expected);
  });
});
