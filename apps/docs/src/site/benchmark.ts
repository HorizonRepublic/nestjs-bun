import numbers from '../data/benchmark.json';
import type {
  BenchmarkData,
  Claim,
  Comparison,
  Machine,
  Metric,
  Row,
  ScenarioGroup,
  ScenarioNumbers,
  Spread,
  Target,
  Verdict,
} from './benchmark-data.ts';
import { InvalidBenchmarkError } from './errors/invalid-benchmark.error.ts';

interface MetricInfo {
  readonly unit: string;

  /** The head of its column. */
  readonly label: string;
  readonly isHigherBetter: boolean;
  readonly digits: number;
}

/** The numbers of the last run, with the names that readers see. */
export abstract class Benchmark {
  public static readonly data: BenchmarkData = Benchmark.read(numbers);

  public static readonly own: Target = { id: 'bun-adapter', name: 'BunAdapter', runtime: 'Bun' };

  /** What a new application of Nest has. */
  public static readonly usual: Target = {
    id: 'express-nodejs',
    name: 'Express',
    runtime: 'Node.js',
  };

  /** The other adapters of Nest. */
  public static readonly others: readonly Target[] = [
    Benchmark.usual,
    { id: 'fastify-nodejs', name: 'Fastify', runtime: 'Node.js' },
    { id: 'node-adapter-nodejs', name: 'node:http', runtime: 'Node.js' },
    { id: 'express', name: 'Express', runtime: 'Bun' },
    { id: 'fastify', name: 'Fastify', runtime: 'Bun' },
    { id: 'node-adapter', name: 'node:http', runtime: 'Bun' },
  ];

  /** The server below all of them, which does less. */
  public static readonly ceiling: Target = {
    id: 'bun-serve',
    name: 'Bun.serve',
    runtime: 'no NestJS',
  };

  /** Medians that are closer are no difference, in percent. */
  public static readonly smallestDifference = 2;

  private static readonly groups: readonly ScenarioGroup[] = [
    { id: 'basics', title: 'Basics' },
    { id: 'bodies', title: 'Bodies and files' },
    { id: 'framework', title: 'Nest features' },
    { id: 'middleware', title: 'Middleware' },
    { id: 'packages', title: 'Packages' },
    { id: 'ws', title: 'WebSocket' },
    { id: 'socket.io', title: 'Socket.IO' },
  ];

  private static readonly metrics: Readonly<Record<Metric, MetricInfo>> = {
    throughput: { unit: 'per second', label: 'Per second', isHigherBetter: true, digits: 0 },
    cpuUs: {
      unit: 'Microseconds of CPU time per request',
      label: 'CPU, us each',
      isHigherBetter: false,
      digits: 1,
    },
    ratedP50Us: { unit: 'Microseconds', label: 'p50', isHigherBetter: false, digits: 0 },
    ratedP99Us: { unit: 'Microseconds', label: 'p99', isHigherBetter: false, digits: 0 },
    clientKb: {
      unit: 'KB of memory per client',
      label: 'KB',
      isHigherBetter: false,
      digits: 1,
    },
    memoryAfterMb: {
      unit: 'MB of memory after the load',
      label: 'Memory, MB',
      isHigherBetter: false,
      digits: 0,
    },
    startMs: {
      unit: 'Milliseconds to the first answer',
      label: 'Milliseconds',
      isHigherBetter: false,
      digits: 0,
    },
  };

  /** What is counted where it is not requests. */
  private static readonly counted: Readonly<Record<string, string>> = {
    'ws-echo': 'Messages',
    'ws-broadcast': 'Received messages',
    'ws-connect': 'Connections',
    'socket.io-echo': 'Messages',
    'socket.io-broadcast': 'Received messages',
    'socket.io-connect': 'Connections',
  };

  private static readonly titles: Readonly<Record<string, string>> = {
    text: 'Short text',
    'text-pipelined': 'Short text, pipelined',
    'json-small': 'Small JSON',
    'json-10kb': '10 KB of JSON',
    'params-query': 'Path and query parameters',
    'not-found': 'Unknown path, 404',
    'routes-200': 'Last of 200 routes',
    'post-small': 'POST, small JSON',
    'post-100kb': 'POST, 100 KB of JSON',
    'file-1mb': 'Sending a 1 MB file',
    stream: 'Streaming eight chunks',
    'upload-1mb': 'Uploading a 1 MB file',
    enhancers: 'Guard, interceptor and pipe',
    'class-validator': 'ValidationPipe',
    zod: 'Validation with Zod',
    graphql: 'GraphQL with Apollo',
    'sqlite-read': 'Reading a row from SQLite',
    'middleware-1': 'One middleware',
    'middleware-10': 'Ten middleware',
    cors: 'CORS',
    helmet: 'helmet',
    'cookie-parser': 'cookie-parser',
    compression: 'compression',
    'express-session': 'express-session',
    'middleware-stack': 'Five middleware packages',
    'passport-jwt': 'Passport with a JWT',
    throttler: '@nestjs/throttler',
    'nestjs-cls': 'nestjs-cls',
    'nestjs-pino': 'nestjs-pino',
    sentry: 'Sentry',
    'ws-echo': 'WebSocket, echo',
    'ws-broadcast': 'WebSocket, broadcast to 100',
    'ws-connect': 'WebSocket, connecting',
    'ws-idle-1000': 'WebSocket, 1,000 idle clients',
    'ws-idle-10000': 'WebSocket, 10,000 idle clients',
    'socket.io-echo': 'Socket.IO, echo',
    'socket.io-broadcast': 'Socket.IO, broadcast to 100',
    'socket.io-connect': 'Socket.IO, connecting',
    'socket.io-idle-1000': 'Socket.IO, 1,000 idle clients',
    'socket.io-idle-10000': 'Socket.IO, 10,000 idle clients',
    'events-idle-1000': 'Server-sent events, 1,000 clients',
    start: 'Application startup',
  };

  public static find(name: string): ScenarioNumbers {
    const scenario = Benchmark.data.scenarios.find((one) => one.name === name);

    if (scenario === undefined) {
      throw new InvalidBenchmarkError(`No scenario "${name}" in src/data/benchmark.json`);
    }

    return scenario;
  }

  /** The groups that have a throughput. */
  public static listGroups(): readonly ScenarioGroup[] {
    const compared = Benchmark.compare(Benchmark.usual);

    return Benchmark.groups.filter(({ id }) =>
      compared.some(({ scenario }) => scenario.group === id),
    );
  }

  public static readTitle({ name }: ScenarioNumbers): string {
    return Benchmark.titles[name] ?? name;
  }

  /** What a scenario is about: memory for quiet clients, time for the start, else speed. */
  public static pickMetric({ targets }: ScenarioNumbers): Metric {
    const own = targets[Benchmark.own.id] ?? {};

    if (own.throughput !== undefined) return 'throughput';

    return own.clientKb === undefined ? 'startMs' : 'clientKb';
  }

  /** The unit in words, with what is counted. */
  public static readUnit({ name }: ScenarioNumbers, metric: Metric): string {
    const { unit } = Benchmark.metrics[metric];

    return metric === 'throughput' ? `${Benchmark.counted[name] ?? 'Requests'} ${unit}` : unit;
  }

  public static readDirection(metric: Metric): string {
    return `${Benchmark.metrics[metric].isHigherBetter ? 'higher' : 'lower'} is better`;
  }

  public static readLabel(metric: Metric): string {
    return Benchmark.metrics[metric].label;
  }

  /** The load behind a number: latency has one of its own, after the full load. */
  public static readLoad({ load }: ScenarioNumbers, metric: Metric): string {
    const [full = '', rated = full] = load.split(', then ');

    return metric === 'ratedP50Us' || metric === 'ratedP99Us' ? rated : full;
  }

  /** The adapters that have this number, the best first. */
  public static listRows(scenario: ScenarioNumbers, metric: Metric): readonly Row[] {
    const { isHigherBetter } = Benchmark.metrics[metric];

    return [Benchmark.own, ...Benchmark.others]
      .flatMap((target) => Benchmark.readRow(scenario, metric, target))
      .toSorted((one, other) =>
        isHigherBetter ? other.spread[0] - one.spread[0] : one.spread[0] - other.spread[0],
      );
  }

  /** Empty where the target has no such number. */
  public static readRow(scenario: ScenarioNumbers, metric: Metric, target: Target): readonly Row[] {
    const spread = scenario.targets[target.id]?.[metric];

    return spread === undefined ? [] : [{ target, spread }];
  }

  public static format(value: number, metric: Metric): string {
    const { digits } = Benchmark.metrics[metric];

    return value.toLocaleString('en-US', {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  }

  /** Two digits near 1, where one would hide which side is faster. */
  public static formatRatio(ratio: number): string {
    return `${ratio.toFixed(ratio < 1.095 ? 2 : 1)}x`;
  }

  public static describeMachine({ cpu, cores, memoryMb }: Machine): string {
    return `${cpu}, ${cores} cores, ${Math.round(memoryMb / 1024)} GB`;
  }

  /** The farthest that a round lies from its median, in whole percent. */
  public static readDeviation(scenario: ScenarioNumbers, metric: Metric): number {
    const parts = Benchmark.listRows(scenario, metric).map(
      ({ spread: [median, lowest, highest] }) =>
        Math.max(highest - median, median - lowest) / median,
    );

    return Math.ceil(Math.max(...parts) * 100);
  }

  /** How our adapter does against another in each scenario with a throughput. */
  public static compare(other: Target): readonly Comparison[] {
    return Benchmark.data.scenarios.flatMap((scenario) => Benchmark.compareIn(scenario, other));
  }

  public static count(comparisons: readonly Comparison[], verdict: Verdict): number {
    return comparisons.filter((one) => one.verdict === verdict).length;
  }

  /** The geometric mean, the only one that does not depend on which side is the base. */
  public static averageRatio(comparisons: readonly Comparison[]): number {
    const logs = comparisons.map(({ ratio }) => Math.log(ratio));

    return Math.exp(logs.reduce((sum, log) => sum + log, 0) / logs.length);
  }

  /** Our adapter against the usual one, and against the best of all others. */
  public static listClaims(scenario: ScenarioNumbers): readonly Claim[] {
    const best = Benchmark.compareWithBest(scenario);

    const usual = Benchmark.compareIn(scenario, Benchmark.usual).filter(
      ({ other }) => other !== best?.other,
    );

    return [
      ...usual.map((comparison) => ({ comparison, role: 'the NestJS default' })),
      ...(best === undefined ? [] : [{ comparison: best, role: 'the fastest other adapter' }]),
    ];
  }

  /** Scenarios in which some other adapter is as fast as ours or faster, with the best of them. */
  public static listWeak(
    scenarios: readonly ScenarioNumbers[] = Benchmark.data.scenarios,
  ): readonly Comparison[] {
    return scenarios
      .flatMap(
        (scenario) => Benchmark.findLoss(scenario) ?? Benchmark.compareWithBest(scenario) ?? [],
      )
      .filter(({ verdict }) => verdict !== 'faster')
      .toSorted((one, other) => one.ratio - other.ratio);
  }

  /** The best one may overlap with ours while the next one, whose rounds differ less, does not. */
  private static findLoss(scenario: ScenarioNumbers): Comparison | undefined {
    return Benchmark.others
      .flatMap((other) => Benchmark.compareIn(scenario, other))
      .filter(({ verdict }) => verdict === 'slower')
      .toSorted((one, other) => one.ratio - other.ratio)[0];
  }

  private static compareWithBest(scenario: ScenarioNumbers): Comparison | undefined {
    return Benchmark.others
      .flatMap((other) => Benchmark.compareIn(scenario, other))
      .toSorted((one, other) => one.ratio - other.ratio)[0];
  }

  private static compareIn(scenario: ScenarioNumbers, other: Target): readonly Comparison[] {
    const own = scenario.targets[Benchmark.own.id]?.throughput;
    const theirs = scenario.targets[other.id]?.throughput;

    if (own === undefined || theirs === undefined) return [];

    return [
      {
        other,
        scenario,
        title: Benchmark.readTitle(scenario),
        own: own[0],
        theirs: theirs[0],
        ratio: own[0] / theirs[0],
        verdict: Benchmark.judge(own, theirs),
      },
    ];
  }

  // The import gives lists of numbers where the type has three
  private static read(content: unknown): BenchmarkData {
    if (Benchmark.isData(content)) return content;

    throw new InvalidBenchmarkError('src/data/benchmark.json is no file of tools/benchmark.ts');
  }

  private static isData(content: unknown): content is BenchmarkData {
    return typeof content === 'object' && content !== null && 'machine' in content;
  }

  /** Rounds that overlap are no difference, whatever their medians say. */
  private static judge(own: Spread, theirs: Spread): Verdict {
    const difference = Math.abs(own[0] / theirs[0] - 1) * 100;

    if (difference < Benchmark.smallestDifference) return 'even';
    if (own[1] > theirs[2]) return 'faster';

    return own[2] < theirs[1] ? 'slower' : 'even';
  }
}
