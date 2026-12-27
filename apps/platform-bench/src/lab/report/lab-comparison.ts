import { Statistics } from '../math/statistics.ts';
import { Metrics } from '../run/metrics.ts';
import type { ComparedValue, Verdict } from '../types/comparison.ts';
import type { MetricInfo } from '../types/metrics.ts';
import type { LabResult, SideReport } from '../types/result.ts';
import type { ValueRange } from '../types/statistics.ts';
import { Markdown } from './markdown.ts';
import { ResultTable } from './result-table.ts';

/** A target or a scenario of a run. */
interface Named {
  readonly name: string;
}

/**
 * Holds two runs against each other.
 *
 * A difference counts when no round of one side lies among those of the other and the medians
 * differ by more than a metric can by chance. With four rounds each, equal servers look
 * different in 3 of 100 numbers, with five in 1 of 100; so a single finding is a reason to look
 * again, and not yet a result.
 */
export abstract class LabComparison {
  private static readonly fewestRounds = 4;
  private static readonly percent = 100;

  public static compare(before: LabResult, after: LabResult): ComparedValue[] {
    const [earlier, later] = [new ResultTable(before), new ResultTable(after)];
    const names = new Set(after.targets.map(({ name }) => name));
    const targets = before.targets.map(({ name }) => name).filter((name) => names.has(name));

    return before.scenarios.flatMap(({ name: scenario }) =>
      targets.flatMap((target) =>
        Metrics.all.flatMap((metric) => {
          const old = earlier.summarize(scenario, target, metric.key);
          const current = later.summarize(scenario, target, metric.key);

          return old === null || current === null
            ? []
            : [LabComparison.judge({ scenario, target, metric, before: old, after: current })];
        }),
      ),
    );
  }

  /** Targets, scenarios and numbers of only one run, such as those of a server that fails now. */
  public static listLost(before: LabResult, after: LabResult): string[] {
    const [earlier, later] = [new ResultTable(before), new ResultTable(after)];
    const names = new Set(after.targets.map(({ name }) => name));
    const targets = before.targets.map(({ name }) => name).filter((name) => names.has(name));
    const scenarios = new Set(after.scenarios.map(({ name }) => name));
    const shared = before.scenarios.map(({ name }) => name).filter((name) => scenarios.has(name));

    const describe = (scenario: string, target: string, isBefore: boolean): string[] => {
      const [own, other] = isBefore ? [earlier, later] : [later, earlier];

      const labels = Metrics.all
        .filter(
          ({ key }) =>
            own.summarize(scenario, target, key) !== null &&
            other.summarize(scenario, target, key) === null,
        )
        .map(({ label }) => label);

      const side = isBefore ? 'before' : 'after';

      return labels.length === 0
        ? []
        : [`${scenario} on ${target}, only ${side}: ${labels.join(', ')}`];
    };

    const numbers = shared.flatMap((scenario) =>
      targets.flatMap((target) =>
        [true, false].flatMap((isBefore) => describe(scenario, target, isBefore)),
      ),
    );

    return [
      ...LabComparison.listAlone('the target', before.targets, after.targets),
      ...LabComparison.listAlone('the scenario', before.scenarios, after.scenarios),
      ...numbers,
    ];
  }

  private static listAlone(
    kind: string,
    before: readonly Named[],
    after: readonly Named[],
  ): string[] {
    const old = new Set(before.map(({ name }) => name));
    const current = new Set(after.map(({ name }) => name));

    return [
      ...[...old.difference(current)].map((name) => `${kind} ${name}, only before`),
      ...[...current.difference(old)].map((name) => `${kind} ${name}, only after`),
    ];
  }

  /** The findings as Markdown; `showsAll` adds the numbers without a difference. */
  public static write(before: LabResult, after: LabResult, showsAll: boolean): string {
    const compared = LabComparison.compare(before, after);

    const shown = compared.filter(
      ({ verdict }) => showsAll || verdict === 'better' || verdict === 'worse',
    );

    const counts = [...Map.groupBy(compared, ({ verdict }) => verdict)].map(
      ([verdict, values]) => `${verdict}: ${values.length}`,
    );

    const obstacles = LabComparison.listObstacles(before, after);
    const lost = LabComparison.listLost(before, after);
    const isJudged = compared.some(({ verdict }) => verdict !== 'too few rounds');

    return [
      `# ${before.startedAt} against ${after.startedAt}`,
      `Code of the servers: ${LabComparison.describeCode(before)} and ${LabComparison.describeCode(after)}.`,
      ...(obstacles.length === 0
        ? []
        : ['**The runs differ in more than one thing:**', Markdown.formatList(obstacles)]),
      ...(lost.length === 0
        ? []
        : ['**What only one of the runs has:**', Markdown.formatList(lost)]),
      `${compared.length} numbers compared; ${counts.join(', ')}.`,
      ...(shown.length === 0
        ? [
            isJudged
              ? 'No difference of the numbers compared is larger than the spread.'
              : 'No number has enough rounds to be judged.',
          ]
        : [
            Markdown.formatTable(
              ['scenario', 'target', 'number', 'before', 'after', 'change', 'verdict'],
              shown.map((value) => LabComparison.formatRow(value)),
            ),
          ]),
      '',
    ].join('\n\n');
  }

  private static describeCode({ server: { software } }: LabResult): string {
    return `${software.commit}${software.hasLocalChanges ? ' with local changes' : ''}`;
  }

  private static judge(pair: Omit<ComparedValue, 'change' | 'verdict'>): ComparedValue {
    const { before, after, metric } = pair;
    const difference = after.median - before.median;

    // From 0 every change is infinite, and memory may even be less than before the clients came
    const change = difference === 0 ? 0 : difference / Math.abs(before.median);

    return { ...pair, change, verdict: LabComparison.decide(before, after, metric, change) };
  }

  private static decide(
    before: ValueRange,
    after: ValueRange,
    { isHigherBetter, smallestChange }: MetricInfo,
    change: number,
  ): Verdict {
    if (Math.min(before.count, after.count) < LabComparison.fewestRounds) return 'too few rounds';

    if (Statistics.overlap(before, after)) return 'within the spread';

    if (Math.abs(change) < smallestChange) return 'too small';

    return change > 0 === isHigherBetter ? 'better' : 'worse';
  }

  /** What else changed, as then nobody knows which change made a difference. */
  private static listObstacles(before: LabResult, after: LabResult): string[] {
    const optionNames = [
      'isQuick',
      'warmupMs',
      'durationMs',
      'settleMs',
      'generator',
      'loadThreads',
      'connections',
      'rate',
      'maxClients',
      'serverLimits',
      'loadLimits',
    ] as const;

    const changedOptions = optionNames.filter(
      (name) => JSON.stringify(before.options[name]) !== JSON.stringify(after.options[name]),
    );

    const loads = new Map(before.scenarios.map(({ name, load }) => [name, load]));

    const changedLoads = after.scenarios.flatMap(({ name, load }) => {
      const old = loads.get(name);

      return old === undefined || old === load ? [] : [`the load of ${name}: ${old} and ${load}`];
    });

    return [
      ...LabComparison.compareSides('servers', before.server, after.server),
      ...LabComparison.compareSides('load', before.load, after.load),
      ...changedOptions.map((name) => `the option ${name}`),
      ...changedLoads,
      ...LabComparison.compareGenerators(before, after),
    ];
  }

  private static compareSides(side: string, before: SideReport, after: SideReport): string[] {
    const [old, current] = [LabComparison.flatten(before), LabComparison.flatten(after)];

    return Object.keys({ ...old, ...current })
      .filter((name) => old[name] !== current[name])
      .map((name) => `${side}, ${name}: ${String(old[name])} and ${String(current[name])}`);
  }

  private static flatten({ machine, software }: SideReport): Record<string, unknown> {
    return { ...machine, bun: software.bun, node: software.node, ...software.packages };
  }

  /** By scenario, as the clients of gateways always come from the built-in one. */
  private static compareGenerators(before: LabResult, after: LabResult): string[] {
    return before.scenarios.flatMap(({ name }) => {
      const old = LabComparison.listGenerators(before, name);
      const current = LabComparison.listGenerators(after, name);

      return old === '' || current === '' || old === current
        ? []
        : [`the generator of ${name}: ${old} and ${current}`];
    });
  }

  private static listGenerators({ measurements }: LabResult, name: string): string {
    const names = measurements
      .filter(({ problems, scenario }) => problems.length === 0 && scenario === name)
      .map(({ generator }) => `${generator.name} ${generator.version}`);

    return [...new Set(names)].toSorted().join(', ');
  }

  private static formatRow(value: ComparedValue): string[] {
    const { scenario, target, metric, before, after, change, verdict } = value;

    const format = ({ median, min, max }: ValueRange): string =>
      `${median.toFixed(metric.digits)} (${min.toFixed(metric.digits)}-${max.toFixed(metric.digits)})`;

    const sign = change > 0 ? '+' : '';
    const percent = `${sign}${(change * LabComparison.percent).toFixed(1)} %`;

    return [
      scenario,
      target,
      metric.label,
      format(before),
      format(after),
      Number.isFinite(change) ? percent : 'from 0',
      verdict,
    ];
  }
}
