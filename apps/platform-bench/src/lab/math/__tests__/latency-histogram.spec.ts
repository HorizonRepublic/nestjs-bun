import { LatencyHistogram } from '../latency-histogram.ts';

const givenHistogram = (values: readonly number[]): LatencyHistogram => {
  const sut = new LatencyHistogram();

  for (const value of values) sut.record(value);

  return sut;
};

describe('LatencyHistogram', () => {
  it('gives the value that a share of all samples does not exceed', () => {
    // Given: 1 to 1000
    const sut = givenHistogram(Array.from({ length: 1000 }, (_, index) => index + 1));

    // When / Then
    expect(sut.readPercentiles()).toEqual({ p50: 500, p90: 900, p99: 990, p999: 999 });
  });

  it.each([2047, 2048, 2049, 4095, 4096, 123_456, 9_876_543, 60_000_000])(
    'keeps %d within 0.1 %% and never makes it smaller',
    (value) => {
      // When
      const { p50 } = givenHistogram([value]).readPercentiles();

      // Then
      expect(p50).toBeGreaterThanOrEqual(value);
      expect(p50).toBeLessThanOrEqual(value * 1.001);
    },
  );

  it('adds up histograms of several workers', () => {
    // Given
    const sut = givenHistogram([1, 1, 1]);

    // When
    sut.add(givenHistogram([100, 100, 100, 100]).export());

    // Then
    expect(sut.readPercentiles().p50).toBe(100);
  });

  it('has no percentiles without samples', () => {
    expect(givenHistogram([]).readPercentiles().p50).toBeNaN();
  });

  it('keeps a latency beyond its range in the last bucket', () => {
    expect(givenHistogram([Number.MAX_SAFE_INTEGER]).readPercentiles().p50).toBeGreaterThan(1e9);
  });
});
