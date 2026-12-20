import type { BenchSample, BenchSamples, ReportRow } from './types/result.ts';

/** Turns benchmark samples into medians per target and route, and into a Markdown table. */
export abstract class BenchReport {
  private static readonly columns = [
    'target',
    'route',
    'rps',
    'p50 us',
    'p99 us',
    'CPU us/req',
    'RSS MB',
    'non-2xx',
  ];
  private static readonly dividerCell = '---';

  /** The middle value; the upper middle one for an even count. */
  public static calculateMedian(values: number[]): number {
    const sorted = values.toSorted((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);

    return sorted[middle] ?? Number.NaN;
  }

  /** Medians per target and route, with throughput relative to the baseline target. */
  public static summarize(samples: BenchSamples, baseline: string): ReportRow[] {
    const rows: ReportRow[] = [];

    for (const [target, byRoute] of samples) {
      for (const [route, routeSamples] of byRoute) {
        const baselineSamples = samples.get(baseline)?.get(route) ?? [];

        rows.push(BenchReport.summarizeRoute(target, route, routeSamples, baselineSamples));
      }
    }

    return rows;
  }

  /** The report as a Markdown table. */
  public static formatMarkdown(rows: ReportRow[], baseline: string): string {
    const [target, route, rps, ...measures] = BenchReport.columns;

    const columns = [target, route, rps, `x ${baseline}`, ...measures].filter(
      (column) => column !== undefined,
    );

    const header = BenchReport.toMarkdownRow(columns);
    const divider = BenchReport.toMarkdownRow(columns.map(() => BenchReport.dividerCell));
    const lines = rows.map((row) => BenchReport.toMarkdownRow(BenchReport.formatCells(row)));

    return [header, divider, ...lines].join('\n');
  }

  private static summarizeRoute(
    target: string,
    route: string,
    samples: BenchSample[],
    baselineSamples: BenchSample[],
  ): ReportRow {
    const requestsPerSecond = BenchReport.calculateSampleMedian(samples, 'requestsPerSecond');

    const baselineRequestsPerSecond = BenchReport.calculateSampleMedian(
      baselineSamples,
      'requestsPerSecond',
    );

    // One failing round must show, so errors are the worst round, not the median
    const worstErrorResponses = Math.max(...samples.map((sample) => sample.errorResponses));

    return {
      target,
      route,
      requestsPerSecond,
      relativeToBaseline: requestsPerSecond / baselineRequestsPerSecond,
      p50Us: BenchReport.calculateSampleMedian(samples, 'p50Us'),
      p99Us: BenchReport.calculateSampleMedian(samples, 'p99Us'),
      cpuUsPerRequest: BenchReport.calculateSampleMedian(samples, 'cpuUsPerRequest'),
      rssMb: BenchReport.calculateSampleMedian(samples, 'rssMb'),
      errorResponses: worstErrorResponses,
    };
  }

  private static calculateSampleMedian(samples: BenchSample[], key: keyof BenchSample): number {
    const values = samples.map((sample) => sample[key]);

    return BenchReport.calculateMedian(values);
  }

  private static formatCells(row: ReportRow): string[] {
    return [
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
  }

  private static toMarkdownRow(cells: string[]): string {
    return `| ${cells.join(' | ')} |`;
  }
}
