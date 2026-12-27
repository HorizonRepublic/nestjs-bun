import { ScenarioCatalog } from '../../catalog/scenario-catalog.ts';
import { TargetCatalog } from '../../catalog/target-catalog.ts';
import { LabResults } from '../../testing/lab-results.ts';
import type { PlanInput } from '../../types/plan.ts';
import { RunPlan } from '../run-plan.ts';

const input: PlanInput = {
  scenarios: ScenarioCatalog.select(['json-small', 'graphql']),
  targets: ['bun-adapter', 'express', 'bun-serve'].map((name) => TargetCatalog.find(name)),
  rounds: 6,
  seed: 1,
};

const listOrders = (seed: number): string[] =>
  Array.from({ length: input.rounds }, (_, index) =>
    RunPlan.build({ ...input, seed })
      .filter(({ round, scenario }) => round === index + 1 && scenario.name === 'json-small')
      .map(({ target }) => target.name)
      .join(' '),
  );

describe('RunPlan.build', () => {
  it('changes the order of targets between rounds, and repeats it for the same seed', () => {
    // When
    const orders = listOrders(1);

    // Then
    expect(new Set(orders).size).toBeGreaterThan(1);
    expect(listOrders(1)).toEqual(orders);
    expect(listOrders(2)).not.toEqual(orders);
  });

  it('finishes a round before the next one', () => {
    // When
    const rounds = RunPlan.build(input).map(({ round }) => round);

    // Then: json-small on three targets and graphql on two
    expect(rounds).toEqual(rounds.toSorted((a, b) => a - b));
    expect(rounds).toHaveLength(5 * input.rounds);
  });
});

describe('RunPlan.listSkipped', () => {
  it('says why a target is missing', () => {
    expect(RunPlan.listSkipped(input)).toEqual([
      {
        scenario: 'graphql',
        target: 'bun-serve',
        reason: expect.stringContaining('no such application'),
      },
    ]);
  });
});

describe('RunPlan.listMissing', () => {
  it('leaves out what is measured, and puts what was invalid at the end', () => {
    // Given
    const plan = RunPlan.build(input);
    const valid = LabResults.buildMeasurement({ target: 'express', round: 2 });
    const invalid = LabResults.buildMeasurement({ round: 3, problems: ['wrong'] });

    // When
    const missing = RunPlan.listMissing(plan, [valid, invalid]);

    // Then
    expect(missing).toHaveLength(plan.length - 1);

    expect(missing.at(-1)).toMatchObject({
      round: 3,
      scenario: { name: 'json-small' },
      target: { name: 'bun-adapter' },
    });

    expect(missing).not.toContainEqual(
      expect.objectContaining({
        round: 2,
        target: TargetCatalog.find('express'),
        scenario: input.scenarios[0],
      }),
    );
  });
});
