import { AnswerCheck } from '../load/answer-check.ts';
import { HttpRequestWriter } from '../load/http-request-writer.ts';
import type { LoadSessions } from '../load/load-sessions.ts';
import { PortBudget } from '../load/port-budget.ts';
import { Statistics } from '../math/statistics.ts';
import type { CheckedAnswer } from '../types/answer.ts';
import type { HostSample, ServerHost, StartedServer } from '../types/host.ts';
import type { HttpJob, LoadOutcome, LoadSession } from '../types/load.ts';
import type { LabOptions } from '../types/options.ts';
import type { RoundNoise } from '../types/result.ts';
import type { MeterReading } from '../types/run.ts';
import type {
  ClientScenario,
  HttpScenario,
  LabScenario,
  StartScenario,
} from '../types/scenario.ts';
import { Metrics } from './metrics.ts';
import { NoiseMeter } from './noise-meter.ts';
import { WireSize } from './wire-size.ts';

/** What the part at a fixed rate adds to a reading. */
type RatedReading = Pick<MeterReading, 'values' | 'problems' | 'warnings'>;

/** One phase of load with the server before and after it. */
interface MeasuredPhase {
  readonly before: HostSample;
  readonly after: HostSample;
  readonly outcome: LoadOutcome;
}

/** Measures one target in one scenario, with a server of its own. */
export class ScenarioMeter {
  private readonly ports = PortBudget.forThisSystem();

  private static readonly probePath = '/bench-probe';
  private static readonly microsecondsPerSecond = 1_000_000;
  private static readonly kilobytesPerMegabyte = 1024;
  private static readonly percent = 100;

  /** Less than this part of the rate means that the server fell behind. */
  private static readonly keptRate = 0.99;

  private static readonly quickConnections = 200;

  /** Warm-up, load, the look for lost answers and the part at a rate may each open their own. */
  private static readonly httpPhases = 4;

  private static readonly quiet: RoundNoise = {
    stealPercent: null,
    foreignPercent: 0,
    generatorPercent: 0,
    loadAverage: 0,
  };

  public constructor(
    private readonly host: ServerHost,
    private readonly sessions: LoadSessions,
    private readonly options: LabOptions,

    /** Whether the load comes from the machine of the servers. */
    private readonly isTogether: boolean,
  ) {}

  /** A reading without numbers, for a server that failed. */
  public static refuse(problems: readonly string[]): MeterReading {
    return {
      generator: { name: 'none', version: '' },
      noise: ScenarioMeter.quiet,
      values: {},
      problems,
      warnings: [],
    };
  }

  public async measure(scenario: LabScenario, target: string): Promise<MeterReading> {
    try {
      if (scenario.kind === 'http') return await this.measureRequests(scenario, target);

      if (scenario.kind === 'clients') return await this.measureClients(scenario, target);

      return await this.measureStarts(scenario, target);
    } catch (error) {
      // A server that is gone explains why the load failed
      const sample = await this.host.sample().catch(() => null);
      const exits = sample === null ? [] : ScenarioMeter.listExit(sample);

      if (exits.length === 0) throw error;

      return ScenarioMeter.refuse(exits);
    } finally {
      await this.host.stop();
    }
  }

  private async measureRequests(scenario: HttpScenario, target: string): Promise<MeterReading> {
    const connections = this.options.connections ?? scenario.connections;

    // As many as are released: every phase may open connections of its own
    const ports = connections * ScenarioMeter.httpPhases;

    await this.ports.reserve(ports);

    const server = await this.startServer(scenario, target);
    const first = await AnswerCheck.ask(scenario.request, server.host, server.port);
    const problems = AnswerCheck.compare(first, scenario.expected);
    const idle = await this.settle();

    // Numbers of a wrong answer would only mislead
    if (problems.length > 0) return ScenarioMeter.refuse(problems);

    const job = this.buildJob(scenario, server, first);

    const { full, rated } = await this.releaseAfter(ports, async () => ({
      full: await this.runPhase(this.sessions.openFullLoad(scenario.request, job)),
      rated: await this.measureAtRate(job, this.options.rate ?? scenario.rate),
    }));

    const settled = await this.settle();
    const last = await AnswerCheck.ask(scenario.request, server.host, server.port);
    const noise = NoiseMeter.measure(full.before, full.after, full.outcome, this.isTogether);
    const values = this.readFullLoad(full);

    return {
      generator: this.sessions.fullLoadGenerator,
      noise,
      values: { ...values, ...rated.values, ...ScenarioMeter.readMemory(idle, settled) },
      problems: [
        ...full.outcome.problems,
        ...rated.problems,
        ...WireSize.compare(full.outcome, first.wireBytes, job),
        ...AnswerCheck.compare(last, scenario.expected),
        ...ScenarioMeter.listExit(settled),
      ],
      warnings: [
        ...new Set([
          ...NoiseMeter.warn(noise, values[Metrics.serverCores] ?? 0, true),
          ...rated.warnings,
        ]),
      ],
    };
  }

  /** Latency at a fixed rate; the server is warm already, so it warms up for half the time. */
  private async measureAtRate(job: HttpJob, rate: number | undefined): Promise<RatedReading> {
    if (rate === undefined) return { values: {}, problems: [], warnings: [] };

    const session = this.sessions.openRated(job, rate);
    const { before, after, outcome } = await this.runPhase(session, 2);
    const { operations, seconds, latency, problems } = outcome;
    const noise = NoiseMeter.measure(before, after, outcome, this.isTogether);

    // The server rests between requests here, so only others can be too busy
    const warnings = NoiseMeter.warn(noise, 0, false);

    if (operations / seconds < rate * ScenarioMeter.keptRate) {
      // Its latency would be that of a growing queue
      const warning = `the server did not keep up with ${rate} requests per second`;

      return { values: {}, problems, warnings: [...warnings, warning] };
    }

    const values = {
      [Metrics.ratedP50]: latency.p50,
      [Metrics.ratedP90]: latency.p90,
      [Metrics.ratedP99]: latency.p99,
      [Metrics.ratedP999]: latency.p999,
    };

    return { values, problems, warnings };
  }

  private async measureClients(scenario: ClientScenario, target: string): Promise<MeterReading> {
    const { protocol, action } = scenario;
    const isQuiet = action === 'idle';
    const clients = Math.min(scenario.clients, this.options.maxClients ?? scenario.clients);
    const maxConnections = this.readMaxConnections();

    // Warm-up and load each open their connections anew
    const ports = action === 'connect' ? maxConnections * 2 : clients;

    await this.ports.reserve(ports);

    const { host, port } = await this.startServer(scenario, target);
    const idle = await this.settle();
    const job = { protocol, action, clients, maxConnections };
    const session = this.sessions.openClients({ kind: 'clients', host, port, ...job });
    const phase = await this.releaseAfter(ports, async () => this.runPhase(session));

    const settled = isQuiet ? phase.after : await this.settle();
    const noise = NoiseMeter.measure(phase.before, phase.after, phase.outcome, this.isTogether);

    const values = isQuiet
      ? ScenarioMeter.readQuiet(idle, phase, clients)
      : this.readFullLoad(phase);

    return {
      generator: this.sessions.clientGenerator,
      noise,
      values: { ...values, ...ScenarioMeter.readMemory(idle, settled) },
      problems: [...phase.outcome.problems, ...ScenarioMeter.listExit(settled)],
      warnings: NoiseMeter.warn(noise, values[Metrics.serverCores] ?? 0, action === 'echo'),
    };
  }

  /** Fewer on macOS, where all programs share the ports; see `PortBudget`. */
  private readMaxConnections(): number {
    if (this.options.isQuick) return ScenarioMeter.quickConnections;

    return process.platform === 'linux' ? 5000 : 1000;
  }

  private async measureStarts(scenario: StartScenario, target: string): Promise<MeterReading> {
    const starts: number[] = [];
    const memory: number[] = [];
    const problems = new Set<string>();
    const count = this.options.isQuick ? 1 : scenario.starts;

    // One more, as the first start reads the files from the disk
    for (let index = 0; index <= count; index++) {
      // oxlint-disable no-await-in-loop -- one start after the other
      const server = await this.startServer(scenario, target, scenario.request.path);
      const answer = await AnswerCheck.ask(scenario.request, server.host, server.port);

      for (const problem of AnswerCheck.compare(answer, scenario.expected)) problems.add(problem);

      const sample = await this.settle();

      for (const problem of ScenarioMeter.listExit(sample)) problems.add(problem);

      await this.host.stop();
      // oxlint-enable no-await-in-loop

      if (index === 0) continue;

      starts.push(server.startMs);
      memory.push(sample.memoryMb);
    }

    return {
      generator: this.sessions.clientGenerator,
      noise: ScenarioMeter.quiet,
      values: {
        [Metrics.start]: Statistics.calculateMedian(starts),
        [Metrics.memoryIdle]: Statistics.calculateMedian(memory),
      },
      problems: [...problems],
      warnings: [],
    };
  }

  private async startServer(
    { app }: LabScenario,
    target: string,
    probePath = ScenarioMeter.probePath,
  ): Promise<StartedServer> {
    return this.host.start({ target, app, probePath, limits: this.options.serverLimits });
  }

  /** Also when the load fails, as its connections keep their ports all the same. */
  private async releaseAfter<Result>(ports: number, load: () => Promise<Result>): Promise<Result> {
    try {
      return await load();
    } finally {
      this.ports.release(ports);
    }
  }

  /** Lets the server rest, then looks at it. */
  private async settle(): Promise<HostSample> {
    await Bun.sleep(this.options.settleMs);

    return this.host.sample();
  }

  private buildJob(scenario: HttpScenario, server: StartedServer, answer: CheckedAnswer): HttpJob {
    const { host, port } = server;

    return {
      kind: 'http',
      host,
      port,
      request: HttpRequestWriter.write(scenario.request, host, port),
      expectedStatus: scenario.expected.status,
      expectedBody: answer.body,
      connections: this.options.connections ?? scenario.connections,
      pipelining: scenario.pipelining,
      rate: null,
    };
  }

  /** Warms up, then measures; a second phase needs less, as the server is warm already. */
  private async runPhase(session: LoadSession, warmupPart = 1): Promise<MeasuredPhase> {
    try {
      await session.open();

      const warmup = await session.run(this.options.warmupMs / warmupPart);

      const before = await this.host.sample();
      const outcome = await session.run(this.options.durationMs);
      const after = await this.host.sample();
      const lateProblems = await session.finish();

      return {
        before,
        after,
        outcome: {
          ...outcome,
          problems: [...new Set([...warmup.problems, ...outcome.problems, ...lateProblems])],
        },
      };
    } finally {
      await session.close();
    }
  }

  private readFullLoad({ before, after, outcome }: MeasuredPhase): Record<string, number> {
    const cpuSeconds = after.cpuSeconds - before.cpuSeconds;
    const { operations, seconds, latency } = outcome;

    return {
      [Metrics.throughput]: operations / seconds,
      [Metrics.cpu]: (cpuSeconds * ScenarioMeter.microsecondsPerSecond) / operations,
      [Metrics.serverCores]: cpuSeconds / seconds,
      [Metrics.p50]: latency.p50,
      [Metrics.p90]: latency.p90,
      [Metrics.p99]: latency.p99,
      [Metrics.p999]: latency.p999,
    };
  }

  private static readQuiet(
    idle: HostSample,
    { before, after, outcome }: MeasuredPhase,
    clients: number,
  ): Record<string, number> {
    const cpuSeconds = after.cpuSeconds - before.cpuSeconds;
    const grownKb = (after.memoryMb - idle.memoryMb) * ScenarioMeter.kilobytesPerMegabyte;

    return {
      [Metrics.clientMemory]: grownKb / clients,
      [Metrics.idleCpu]: (cpuSeconds / outcome.seconds) * ScenarioMeter.percent,
    };
  }

  private static readMemory(idle: HostSample, settled: HostSample): Record<string, number> {
    return {
      [Metrics.memoryIdle]: idle.memoryMb,
      [Metrics.memoryPeak]: settled.peakMemoryMb,
      [Metrics.memoryAfter]: settled.memoryMb,
    };
  }

  private static listExit({ exitReason }: HostSample): string[] {
    return exitReason === null ? [] : [`the server is gone: ${exitReason}`];
  }
}
