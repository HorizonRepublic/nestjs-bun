import { Statistics } from '../math/statistics.ts';
import { Metrics } from '../run/metrics.ts';
import type { MetricInfo } from '../types/metrics.ts';
import type { LabResult, Measurement, ScenarioRecord, SideReport } from '../types/result.ts';
import type { ValueRange } from '../types/statistics.ts';
import { Markdown } from './markdown.ts';
import { ResultTable } from './result-table.ts';

/** Writes the report of a run from its file alone. */
export class LabReport {
  /** Ratios are given against this target, which everybody knows. */
  public static readonly usualBaseline = 'express';

  private static readonly none = '-';

  private readonly table: ResultTable;

  public constructor(
    private readonly result: LabResult,
    private readonly baseline: string,
  ) {
    this.table = new ResultTable(result);
  }

  public write(): string {
    const groups = Map.groupBy(this.result.scenarios, ({ group }) => group);

    return [
      `# Benchmark of ${this.result.startedAt}`,
      ...this.writeDoubts(),
      '## Where and with what',
      this.writeSides(),
      this.writeRun(),
      '## How to read it',
      this.writeLegend(),
      ...[...groups].flatMap(([group, scenarios]) => this.writeGroup(group, scenarios)),
      ...this.writeInvalid(),
      ...this.writeWarnings(),
      ...this.writeSkipped(),
      '## Versions of packages',
      this.writePackages(),
      '',
    ].join('\n\n');
  }

  private writeDoubts(): string[] {
    const { isComplete, options } = this.result;

    return [
      ...(options.isQuick
        ? ['**A quick run: it proves that the scenarios work. Its numbers mean nothing.**']
        : []),
      ...(isComplete ? [] : ['**The run did not reach its end; rounds are missing.**']),
    ];
  }

  private writeSides(): string {
    const { server, load } = this.result;
    const [left, right] = [LabReport.listFacts(server), LabReport.listFacts(load)];

    return Markdown.formatTable(
      ['', 'servers', 'load'],
      left.map(([name, value], index) => [name, value, right[index]?.[1] ?? LabReport.none]),
    );
  }

  private static listFacts({ machine, software }: SideReport): [name: string, value: string][] {
    const changes = software.hasLocalChanges ? ' with changes' : '';

    return [
      ['system', `${machine.system}, ${machine.kernel}, ${machine.architecture}`],
      ['CPU', `${machine.cpu}, ${machine.logicalCores} logical cores`],
      ['memory', `${machine.memoryMb} MB`],
      ['governor', machine.governor],
      ['virtualisation', machine.virtualisation],
      ['CPU limit of the group', machine.cpuLimit],
      ['memory limit of the group', machine.memoryLimit],
      ['open files', machine.openFilesLimit],
      ['Bun', software.bun],
      ['Node.js', software.node ?? 'not installed'],
      ['commit', `${software.commit}${changes}`],
    ];
  }

  private writeRun(): string {
    const { options, commandLine, updatedAt } = this.result;
    const { serverLimits, loadLimits } = options;

    return Markdown.formatList([
      `Command: \`${commandLine}\``,
      `Rounds: ${options.rounds}, warm-up ${options.warmupMs} ms, load ${options.durationMs} ms, seed ${options.seed}`,
      `Cores of the server: ${serverLimits.cores ?? 'not bound'}; of the load: ${loadLimits.cores ?? 'not bound'}, ${options.loadThreads} threads`,
      `Last measurement: ${updatedAt}`,
    ]);
  }

  private writeLegend(): string {
    return Markdown.formatList([
      'Each value is the median of the valid rounds, with the lowest and the highest in brackets.',
      `"x ${this.baseline}" compares the throughput; "~" says that the rounds of both overlap, so it is no difference.`,
      '"At rate" is the latency at a fixed number of requests per second, from the moment each was due. Latency at full load is that of a queue and only good to compare.',
      'CPU time is that of the server process, user and system.',
    ]);
  }

  private writeGroup(group: string, scenarios: readonly ScenarioRecord[]): string[] {
    return [`## ${group}`, ...scenarios.flatMap((scenario) => this.writeScenario(scenario))];
  }

  private writeScenario(scenario: ScenarioRecord): string[] {
    const { name, about, load } = scenario;

    const targets = this.result.targets
      .map((target) => target.name)
      .filter((target) => this.table.listAll(name, target).length > 0);

    if (targets.length === 0) return [];

    const metrics = Metrics.all.filter(({ key }) =>
      targets.some((target) => this.table.summarize(name, target, key) !== null),
    );

    // Only a rate has a target that all others are held against
    const hasRatio = metrics.some(({ key }) => key === Metrics.throughput);
    const ratio = hasRatio ? [`x ${this.baseline}`] : [];
    const columns = ['target', ...ratio, ...metrics.map(({ label }) => label), 'rounds'];

    return [
      `### ${name}`,
      `${about}. ${load}.${this.writeVersions(scenario)}`,
      Markdown.formatTable(
        columns,
        targets.map((target) => this.buildRow(name, target, metrics)),
      ),
    ];
  }

  private writeVersions({ packages }: ScenarioRecord): string {
    if (packages.length === 0) return '';

    const { packages: versions } = this.result.server.software;

    return ` With ${packages.map((name) => `${name} ${versions[name] ?? ''}`.trim()).join(', ')}.`;
  }

  private buildRow(scenario: string, target: string, metrics: readonly MetricInfo[]): string[] {
    const hasRatio = metrics.some(({ key }) => key === Metrics.throughput);

    const valid = this.table.listValid(scenario, target).length;

    const cells = metrics.map((metric) =>
      LabReport.formatRange(this.table.summarize(scenario, target, metric.key), metric, valid),
    );

    return [
      target,
      ...(hasRatio ? [this.compareWithBaseline(scenario, target)] : []),
      ...cells,
      this.countRounds(scenario, target),
    ];
  }

  private compareWithBaseline(scenario: string, target: string): string {
    const own = this.table.summarize(scenario, target, Metrics.throughput);
    const base = this.table.summarize(scenario, this.baseline, Metrics.throughput);

    if (own === null || base === null) return LabReport.none;

    const isSame = target !== this.baseline && Statistics.overlap(own, base);

    return `${isSame ? '~' : ''}${(own.median / base.median).toFixed(2)}`;
  }

  private countRounds(scenario: string, target: string): string {
    const valid = this.table.listValid(scenario, target).length;

    return `${valid}/${this.result.options.rounds}`;
  }

  /** A server that fell behind the rate has no latency in that round, though the round counts. */
  private static formatRange(
    range: ValueRange | null,
    { digits }: MetricInfo,
    valid: number,
  ): string {
    if (range === null) return LabReport.none;

    const [median, min, max] = [range.median, range.min, range.max].map((value) =>
      value.toFixed(digits),
    );

    const value = range.count === 1 ? `${median}` : `${median} (${min}-${max})`;

    return range.count < valid ? `${value}, ${range.count} of ${valid} rounds` : value;
  }

  private writeInvalid(): string[] {
    const invalid = this.result.measurements.filter(({ problems }) => problems.length > 0);

    if (invalid.length === 0) return [];

    return [
      '## Invalid measurements',
      'None of these is in a table above.',
      Markdown.formatTable(
        ['scenario', 'target', 'round', 'problem'],
        invalid.map(({ scenario, target, round, problems }) => [
          scenario,
          target,
          String(round),
          problems.join('; '),
        ]),
      ),
    ];
  }

  private writeWarnings(): string[] {
    const doubts = this.result.measurements.flatMap((made) =>
      made.warnings.map((warning) => ({ warning, made })),
    );

    if (doubts.length === 0) return [];

    const rows = [...Map.groupBy(doubts, ({ warning }) => warning)].map(([warning, found]) => [
      warning,
      String(found.length),
      LabReport.listPlaces(found.map(({ made }) => made)),
    ]);

    return [
      '## Reasons to doubt',
      Markdown.formatTable(['warning', 'measurements', 'scenarios'], rows),
    ];
  }

  private static listPlaces(measurements: readonly Measurement[]): string {
    return [...new Set(measurements.map(({ scenario }) => scenario))].join(', ');
  }

  private writeSkipped(): string[] {
    const { skipped } = this.result;

    if (skipped.length === 0) return [];

    const rows = [...Map.groupBy(skipped, ({ target, reason }) => `${target}\n${reason}`)].map(
      ([key, pairs]) => {
        const [target = '', reason = ''] = key.split('\n');

        return [target, reason, pairs.map(({ scenario }) => scenario).join(', ')];
      },
    );

    return ['## Left out', Markdown.formatTable(['target', 'reason', 'scenarios'], rows)];
  }

  private writePackages(): string {
    const { packages } = this.result.server.software;

    return Object.entries(packages)
      .map(([name, version]) => `${name} ${version}`)
      .join(', ');
  }
}
