import { BenchReport } from '../report.ts';
import type { BenchSample, BenchSamples } from '../types/result.ts';

const givenSample = (requestsPerSecond: number): BenchSample => ({
  requestsPerSecond,
  requests: requestsPerSecond * 8,
  errorResponses: 0,
  p50Us: 300,
  p99Us: 800,
  cpuUsPerRequest: 5.25,
  rssMb: 75,
});

const givenSamples = (): BenchSamples =>
  new Map([
    ['bun-raw', new Map([['GET /json', [givenSample(200), givenSample(240), givenSample(220)]]])],
    ['bun', new Map([['GET /json', [givenSample(180), givenSample(170), givenSample(176)]]])],
  ]);

describe('BenchReport.calculateMedian', () => {
  it('takes the middle value without reordering the input', () => {
    // Given
    const values = [3, 1, 2];

    // When / Then
    expect(BenchReport.calculateMedian(values)).toBe(2);
    expect(values).toEqual([3, 1, 2]);
  });

  it('gives NaN for no values', () => {
    expect(BenchReport.calculateMedian([])).toBeNaN();
  });
});

describe('BenchReport.summarize', () => {
  it('reports medians and throughput relative to the baseline', () => {
    // When
    const rows = BenchReport.summarize(givenSamples(), 'bun-raw');

    // Then
    expect(rows).toEqual([
      expect.objectContaining({ target: 'bun-raw', requestsPerSecond: 220, relativeToBaseline: 1 }),
      expect.objectContaining({ target: 'bun', requestsPerSecond: 176, relativeToBaseline: 0.8 }),
    ]);
  });
});

describe('BenchReport.summarize with failed requests', () => {
  it('reports the worst round, so one failing round is not hidden by the median', () => {
    // Given
    const failing = { ...givenSample(200), errorResponses: 40 };

    const samples: BenchSamples = new Map([
      ['bun-raw', new Map([['GET /json', [givenSample(200), failing, givenSample(210)]]])],
    ]);

    // When
    const [row] = BenchReport.summarize(samples, 'bun-raw');

    // Then
    expect(row?.errorResponses).toBe(40);
  });
});

describe('BenchReport.formatMarkdown', () => {
  it('renders one table row per target and route', () => {
    // When
    const table = BenchReport.formatMarkdown(
      BenchReport.summarize(givenSamples(), 'bun-raw'),
      'bun-raw',
    );

    // Then
    expect(table.split('\n')).toEqual([
      '| target | route | rps | x bun-raw | p50 us | p99 us | CPU us/req | RSS MB | non-2xx |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      '| bun-raw | GET /json | 220 | 1.00 | 300 | 800 | 5.25 | 75 | 0 |',
      '| bun | GET /json | 176 | 0.80 | 300 | 800 | 5.25 | 75 | 0 |',
    ]);
  });
});
