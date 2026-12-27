import type { LabScenario } from './scenario.ts';
import type { LabTarget } from './target.ts';

/** One measurement that is still to be done. */
export interface PlannedMeasurement {
  readonly scenario: LabScenario;
  readonly target: LabTarget;
  readonly round: number;
  readonly position: number;
}

/** What a plan is made from. */
export interface PlanInput {
  readonly scenarios: readonly LabScenario[];
  readonly targets: readonly LabTarget[];
  readonly rounds: number;
  readonly seed: number;
}
