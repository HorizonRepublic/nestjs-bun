import { ScenarioCatalog } from '../../catalog/scenario-catalog.ts';
import { TargetCatalog } from '../../catalog/target-catalog.ts';
import { LabResults } from '../../testing/lab-results.ts';
import { RunEstimate } from '../run-estimate.ts';
import { RunPlan } from '../run-plan.ts';

const estimate = (name: string, ...args: readonly string[]): number => {
  const plan = RunPlan.build({
    scenarios: ScenarioCatalog.select([name]),
    targets: [TargetCatalog.find('bun-adapter')],
    rounds: 1,
    seed: 1,
  });

  return RunEstimate.sum(
    plan,
    LabResults.buildOptions('--warmup', '4', '--duration', '10', ...args),
  );
};

describe('RunEstimate', () => {
  it.each([
    ['not-found', 17_500],
    ['json-small', 29_500],
    ['ws-echo', 17_500],
    ['ws-idle-10000', 22_500],
    ['start', 18_700],
  ])('takes for %s %d ms', (name, milliseconds) => {
    expect(estimate(name)).toBe(milliseconds);
  });

  it('counts the part at a rate that was asked for', () => {
    expect(estimate('not-found', '--rate', '500')).toBe(29_500);
  });
});
