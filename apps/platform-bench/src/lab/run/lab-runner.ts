import type { ServerHost } from '../types/host.ts';
import type { LabOptions } from '../types/options.ts';
import type { PlannedMeasurement } from '../types/plan.ts';
import type { Measurement } from '../types/result.ts';
import type { RunEnd } from '../types/run.ts';
import type { ResultStore } from './result-store.ts';
import { RunEstimate } from './run-estimate.ts';
import { RunPlan } from './run-plan.ts';
import { ScenarioMeter } from './scenario-meter.ts';

/** What a run works with. */
interface RunnerParts {
  readonly host: ServerHost;
  readonly meter: Pick<ScenarioMeter, 'measure'>;
  readonly store: ResultStore;
  readonly options: LabOptions;

  /** Gets a line of text after each measurement. */
  report(line: string): void;
}

/** Goes through a plan, one measurement at a time, until its end or that of the time. */
export class LabRunner {
  private static readonly msPerMinute = 60_000;

  /** So many scenarios without one good measurement in between are no fault of theirs. */
  private static readonly maxFailedScenarios = 3;
  private static readonly maxFailures = 8;

  private failures: string[] = [];

  // They come one after the other when a run goes on, so they say nothing about the machine
  private knownFailures: ReadonlySet<string> = new Set();

  public constructor(private readonly parts: RunnerParts) {}

  public async run(plan: readonly PlannedMeasurement[], maxMinutes: number): Promise<RunEnd> {
    const { store } = this.parts;
    const { measurements } = store.current;
    const missing = RunPlan.listMissing(plan, measurements);
    const deadline = Date.now() + maxMinutes * LabRunner.msPerMinute;

    this.knownFailures = new Set(
      measurements
        .filter(({ problems }) => problems.length > 0)
        .map(({ scenario, target }) => LabRunner.writeKey(scenario, target)),
    );

    for (const [index, planned] of missing.entries()) {
      // oxlint-disable no-await-in-loop -- one at a time, or they would skew each other
      const obstacle = await this.findObstacle(planned, deadline);

      if (obstacle !== null) {
        await store.finish(false);

        return obstacle;
      }

      const measurement = await this.measure(planned);

      await store.add(measurement);
      // oxlint-enable no-await-in-loop
      this.parts.report(LabRunner.describe(measurement, index + 1, missing.length));
    }

    await store.finish(true);

    return 'complete';
  }

  /** What forbids the next measurement; the run can be resumed later. */
  private async findObstacle(
    { scenario }: PlannedMeasurement,
    deadline: number,
  ): Promise<RunEnd | null> {
    const { host, options } = this.parts;

    if (this.isBroken()) return 'too many failures';

    if (Date.now() + RunEstimate.calculate(scenario, options) > deadline) return 'out of time';

    // One lost question to an agent must not end the night
    const freeMemoryMb = await host.readFreeMemoryMb().catch(() => null);
    const isShort = freeMemoryMb !== null && freeMemoryMb < options.minFreeMemoryMb;

    return isShort ? 'too little free memory' : null;
  }

  private isBroken(): boolean {
    const scenarios = new Set(this.failures);

    return (
      this.failures.length >= LabRunner.maxFailures &&
      scenarios.size >= LabRunner.maxFailedScenarios
    );
  }

  private async measure({
    scenario,
    target,
    round,
    position,
  }: PlannedMeasurement): Promise<Measurement> {
    const startedAt = new Date();

    const reading = await this.parts.meter
      .measure(scenario, target.name)
      .catch((error: unknown) => ScenarioMeter.refuse([String(error)]));

    if (reading.problems.length === 0) {
      this.failures = [];
    } else if (!this.knownFailures.has(LabRunner.writeKey(scenario.name, target.name))) {
      this.failures.push(scenario.name);
    }

    return {
      scenario: scenario.name,
      target: target.name,
      round,
      position,
      startedAt: startedAt.toISOString(),
      tookMs: Date.now() - startedAt.getTime(),
      ...reading,
    };
  }

  private static writeKey(scenario: string, target: string): string {
    return `${scenario} ${target}`;
  }

  private static describe(made: Measurement, index: number, count: number): string {
    const { scenario, target, round, problems, warnings } = made;
    const verdict = problems.length === 0 ? 'ok' : `INVALID: ${problems.join('; ')}`;
    const doubts = warnings.length === 0 ? '' : ` (${warnings.join('; ')})`;

    return `${index}/${count} round ${round} ${scenario} on ${target}: ${verdict}${doubts}`;
  }
}
