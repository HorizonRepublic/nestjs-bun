import { TargetCatalog } from '../catalog/target-catalog.ts';
import { SeededShuffle } from '../math/seeded-shuffle.ts';
import type { PlanInput, PlannedMeasurement } from '../types/plan.ts';
import type { Measurement, SkippedPair } from '../types/result.ts';

/**
 * The order of all measurements.
 *
 * Why: whole rounds follow each other, so a slow hour hits every target, and the targets change
 * places, so none always runs on the machine that another one has warmed up. The seed makes the
 * same order again, which lets a run go on after an interruption.
 */
export abstract class RunPlan {
  private static readonly seedStep = 1009;

  public static build({ scenarios, targets, rounds, seed }: PlanInput): PlannedMeasurement[] {
    return Array.from({ length: rounds }, (_, index) => index + 1).flatMap((round) =>
      scenarios.flatMap((scenario, place) => {
        const present = targets.filter(
          (target) => TargetCatalog.explainAbsence(target, scenario) === null,
        );

        const orderSeed = seed + (round * scenarios.length + place) * RunPlan.seedStep;

        return SeededShuffle.shuffle(present, orderSeed).map((target, position) => ({
          scenario,
          target,
          round,
          position: position + 1,
        }));
      }),
    );
  }

  /** What is missing; the invalid ones come last, so they cannot stop a run at the same place. */
  public static listMissing(
    plan: readonly PlannedMeasurement[],
    done: readonly Measurement[],
  ): PlannedMeasurement[] {
    const problemsByKey = new Map(
      done.map((made) => [
        RunPlan.writeKey(made.scenario, made.target, made.round),
        made.problems.length,
      ]),
    );

    const countProblems = ({ scenario, target, round }: PlannedMeasurement): number | undefined =>
      problemsByKey.get(RunPlan.writeKey(scenario.name, target.name, round));

    const isNew = (planned: PlannedMeasurement): boolean => countProblems(planned) === undefined;
    const isInvalid = (planned: PlannedMeasurement): boolean => (countProblems(planned) ?? 0) > 0;

    return [
      ...plan.filter((planned) => isNew(planned)),
      ...plan.filter((planned) => isInvalid(planned)),
    ];
  }

  public static listSkipped({ scenarios, targets }: PlanInput): SkippedPair[] {
    return scenarios.flatMap((scenario) =>
      targets.flatMap((target) => {
        const reason = TargetCatalog.explainAbsence(target, scenario);

        return reason === null ? [] : [{ scenario: scenario.name, target: target.name, reason }];
      }),
    );
  }

  public static writeKey(scenario: string, target: string, round: number): string {
    return `${scenario} ${target} ${round}`;
  }
}
