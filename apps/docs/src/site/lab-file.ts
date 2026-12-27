import type {
  BenchmarkData,
  Generator,
  Machine,
  NumbersByMetric,
  Spread,
} from './benchmark-data.ts';
import { InvalidBenchmarkError } from './errors/invalid-benchmark.error.ts';

interface LabMeasurement {
  readonly scenario: string;
  readonly target: string;
  readonly generator: Generator;
  readonly values: Readonly<Record<string, number>>;
  readonly problems: readonly string[];
}

interface LabLimits {
  readonly cores: string | null;
}

interface LabMachine {
  readonly system: string;
  readonly kernel: string;
  readonly cpu: string;
  readonly logicalCores: number;
  readonly memoryMb: number;
}

interface LabSide {
  readonly machine: LabMachine;
  readonly software: {
    readonly commit: string;
    readonly bun: string;
    readonly node: string | null;
    readonly packages: Readonly<Record<string, string>>;
  };
}

interface LabResult {
  readonly startedAt: string;
  readonly isComplete: boolean;
  readonly options: {
    readonly rounds: number;
    readonly warmupMs: number;
    readonly durationMs: number;
    readonly serverLimits: LabLimits;
    readonly loadLimits: LabLimits;
  };
  readonly server: LabSide;
  readonly load: LabSide;
  readonly scenarios: readonly {
    readonly name: string;
    readonly group: string;
    readonly about: string;
    readonly load: string;
  }[];
  readonly measurements: readonly LabMeasurement[];
}

/** The result file of the benchmark suite in `apps/platform-bench`, made small for the site. */
export abstract class LabFile {
  private static readonly metrics = [
    'throughput',
    'cpuUs',
    'ratedP50Us',
    'ratedP99Us',
    'clientKb',
    'memoryAfterMb',
    'startMs',
  ] as const;

  public static condense(result: unknown, isSample: boolean): BenchmarkData {
    if (!LabFile.isResult(result)) {
      throw new InvalidBenchmarkError('This is no result file of the suite');
    }

    if (!result.isComplete) throw new InvalidBenchmarkError('The run has not ended');

    const { software } = result.server;
    const machine = LabFile.readMachine(result.server);
    const loadMachine = LabFile.readMachine(result.load);

    return {
      isSample,
      startedAt: result.startedAt,
      rounds: result.options.rounds,
      warmupSeconds: result.options.warmupMs / 1000,
      loadSeconds: result.options.durationMs / 1000,
      machine,
      loadMachine: Bun.deepEquals(machine, loadMachine) ? null : loadMachine,
      serverCores: result.options.serverLimits.cores,
      loadCores: result.options.loadLimits.cores,
      generators: LabFile.readGenerators(result.measurements),
      commit: software.commit,
      bun: software.bun.split(' ')[0] ?? software.bun,
      node: software.node,
      nest: software.packages['@nestjs/core'] ?? '',
      express: software.packages['express'] ?? null,
      fastify: software.packages['fastify'] ?? null,
      scenarios: result.scenarios.map(({ name, group, about, load }) => ({
        name,
        group,
        about,
        load,
        targets: LabFile.readTargets(result.measurements.filter((one) => one.scenario === name)),
      })),
    };
  }

  private static isResult(result: unknown): result is LabResult {
    return typeof result === 'object' && result !== null && 'measurements' in result;
  }

  private static readMachine({ machine }: LabSide): Machine {
    return {
      cpu: machine.cpu,
      cores: machine.logicalCores,
      memoryMb: machine.memoryMb,
      system: machine.system,
      kernel: machine.kernel,
    };
  }

  /** A run takes wrk for some scenarios and its own generator for others. */
  private static readGenerators(measurements: readonly LabMeasurement[]): readonly Generator[] {
    const all = new Map(
      measurements.map(({ generator: { name, version } }) => [name, { name, version }]),
    );

    return [...all.values()];
  }

  private static readTargets(
    measurements: readonly LabMeasurement[],
  ): Record<string, NumbersByMetric> {
    const valid = measurements.filter(({ problems }) => problems.length === 0);
    const targets = [...new Set(valid.map(({ target }) => target))];

    return Object.fromEntries(
      targets.map((target) => {
        const rounds = valid.filter((one) => one.target === target).map(({ values }) => values);

        return [target, LabFile.readMetrics(rounds)];
      }),
    );
  }

  private static readMetrics(rounds: readonly LabMeasurement['values'][]): NumbersByMetric {
    const numbers: Partial<Record<(typeof LabFile.metrics)[number], Spread>> = {};

    for (const metric of LabFile.metrics) {
      const values = rounds.flatMap((round) => round[metric] ?? []);

      if (values.length > 0) numbers[metric] = LabFile.spread(values);
    }

    return numbers;
  }

  private static spread(values: readonly number[]): Spread {
    const sorted = values.toSorted((one, other) => one - other);
    const upper = sorted[Math.floor(sorted.length / 2)] ?? 0;
    const lower = sorted[Math.ceil(sorted.length / 2) - 1] ?? 0;
    const numbers = [(lower + upper) / 2, sorted[0] ?? 0, sorted.at(-1) ?? 0] as const;

    return [LabFile.round(numbers[0]), LabFile.round(numbers[1]), LabFile.round(numbers[2])];
  }

  /** Four digits are more than the runs agree on. */
  private static round(value: number): number {
    return Number(value.toPrecision(4));
  }
}
