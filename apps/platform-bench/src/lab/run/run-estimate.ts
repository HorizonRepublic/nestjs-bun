import type { LabOptions } from '../types/options.ts';
import type { PlannedMeasurement } from '../types/plan.ts';
import type { LabScenario } from '../types/scenario.ts';

/** How long measurements take, to plan a night and to stop in time. */
export abstract class RunEstimate {
  /** Start, checks and stop of a server, and the start of the generator. */
  private static readonly overheadMs = 1500;

  /** A start with its check and stop. */
  private static readonly startMs = 700;

  /** Opening a client and asking it in the end. */
  private static readonly clientMs = 0.5;

  public static sum(plan: readonly PlannedMeasurement[], options: LabOptions): number {
    return plan.reduce(
      (total, { scenario }) => total + RunEstimate.calculate(scenario, options),
      0,
    );
  }

  /** Milliseconds for one measurement. */
  public static calculate(scenario: LabScenario, options: LabOptions): number {
    const { overheadMs, startMs, clientMs } = RunEstimate;
    const { warmupMs, durationMs, settleMs } = options;
    const load = overheadMs + 2 * settleMs + warmupMs + durationMs;

    if (scenario.kind === 'start') return (scenario.starts + 1) * (startMs + settleMs);

    if (scenario.kind === 'http') {
      const isRated = (options.rate ?? scenario.rate) !== undefined;

      return load + (isRated ? warmupMs / 2 + durationMs : 0);
    }

    return load + (scenario.action === 'idle' ? scenario.clients * clientMs : 0);
  }
}
