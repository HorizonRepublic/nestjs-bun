import type { BenchSample, BenchSamples, ReportRow } from './types/result.ts';

/** The middle value; the upper middle one for an even count. */
export const calculateMedian = (values: number[]): number => {
  const sorted = values.toSorted((a, b) => a - b);

  return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN;
};

/** Medians per target and route, with throughput relative to the baseline target. */
export const summarize = (samples: BenchSamples, baseline: string): ReportRow[] => {
  const rows: ReportRow[] = [];

  for (const [target, byRoute] of samples) {
    for (const [route, routeSamples] of byRoute) {
      const baselineSamples = samples.get(baseline)?.get(route) ?? [];

      rows.push(summarizeRoute(target, route, routeSamples, baselineSamples));
    }
  }

  return rows;
};

const summarizeRoute = (
  target: string,
  route: string,
  samples: BenchSample[],
  baselineSamples: BenchSample[],
): ReportRow => {
  const requestsPerSecond = calculateSampleMedian(samples, 'requestsPerSecond');
  const baselineRequestsPerSecond = calculateSampleMedian(baselineSamples, 'requestsPerSecond');

  // One failing round must show, so errors are the worst round, not the median
  const worstErrorResponses = Math.max(...samples.map((sample) => sample.errorResponses));

  return {
    target,
    route,
    requestsPerSecond,
    relativeToBaseline: requestsPerSecond / baselineRequestsPerSecond,
    p50Us: calculateSampleMedian(samples, 'p50Us'),
    p99Us: calculateSampleMedian(samples, 'p99Us'),
    cpuUsPerRequest: calculateSampleMedian(samples, 'cpuUsPerRequest'),
    rssMb: calculateSampleMedian(samples, 'rssMb'),
    errorResponses: worstErrorResponses,
  };
};

const calculateSampleMedian = (samples: BenchSample[], key: keyof BenchSample): number =>
  calculateMedian(samples.map((sample) => sample[key]));

/** The report as a Markdown table. */
export const formatMarkdown = (rows: ReportRow[], baseline: string): string => {
  const columns = [
    'target',
    'route',
    'rps',
    `x ${baseline}`,
    'p50 us',
    'p99 us',
    'CPU us/req',
    'RSS MB',
    'non-2xx',
  ];

  const header = toMarkdownRow(columns);
  const divider = toMarkdownRow(columns.map(() => '---'));
  const lines = rows.map((row) => toMarkdownRow(formatCells(row)));

  return [header, divider, ...lines].join('\n');
};

const formatCells = (row: ReportRow): string[] => [
  row.target,
  row.route,
  String(Math.round(row.requestsPerSecond)),
  row.relativeToBaseline.toFixed(2),
  row.p50Us.toFixed(0),
  row.p99Us.toFixed(0),
  row.cpuUsPerRequest.toFixed(2),
  row.rssMb.toFixed(0),
  String(row.errorResponses),
];

const toMarkdownRow = (cells: string[]): string => `| ${cells.join(' | ')} |`;
