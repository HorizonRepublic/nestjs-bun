import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ScenarioCatalog } from '../../catalog/scenario-catalog.ts';
import { TargetCatalog } from '../../catalog/target-catalog.ts';
import { FakeHost } from '../../testing/fake-host.ts';
import { LabResults } from '../../testing/lab-results.ts';
import type { MeterReading, RunEnd } from '../../types/run.ts';
import { LabRunner } from '../lab-runner.ts';
import { ResultStore } from '../result-store.ts';
import { RunPlan } from '../run-plan.ts';
import { ScenarioMeter } from '../scenario-meter.ts';

const plan = RunPlan.build({
  scenarios: ScenarioCatalog.select(['not-found']),
  targets: [TargetCatalog.find('bun-adapter')],
  rounds: 10,
  seed: 1,
});

const fail = async (): Promise<MeterReading> => Promise.reject(new TypeError('gone'));

describe('LabRunner', () => {
  const host = new FakeHost();
  const lines: string[] = [];
  let folder: string;
  let store: ResultStore;

  const run = async (
    measure: () => Promise<MeterReading>,
    maxMinutes = Number.POSITIVE_INFINITY,
    planned = plan,
  ): Promise<RunEnd> => {
    const sut = new LabRunner({
      host,
      meter: { measure },
      store,
      options: LabResults.buildOptions(),
      report: (line): void => {
        lines.push(line);
      },
    });

    return sut.run(planned, maxMinutes);
  };

  beforeEach(async () => {
    host.freeMemoryMb = null;
    lines.length = 0;
    folder = await mkdtemp(join(tmpdir(), 'bench-runner-'));
    store = await ResultStore.create(join(folder, 'run.json'), LabResults.build({}));
  });

  afterEach(async () => {
    await rm(folder, { recursive: true });
  });

  it('measures the whole plan and keeps failures as invalid', async () => {
    // Given
    let count = 0;

    // When
    const end = await run(async () => {
      count++;

      if (count === 3) throw new TypeError('the third fails');

      return Promise.resolve(ScenarioMeter.refuse([]));
    });

    // Then
    const invalid = store.current.measurements.filter(({ problems }) => problems.length > 0);

    expect(end).toBe('complete');
    expect(store.current.measurements).toHaveLength(plan.length);

    expect(invalid).toEqual([
      expect.objectContaining({ round: 3, problems: ['TypeError: the third fails'] }),
    ]);

    expect(lines).toHaveLength(plan.length);
    expect(lines[2]).toContain('INVALID');
  });

  it('goes on where a run was interrupted', async () => {
    // Given
    const measure = jest.fn(async () => Promise.resolve(ScenarioMeter.refuse([])));

    await store.add(LabResults.buildMeasurement({ scenario: 'not-found', round: 4 }));

    // When
    await run(measure);

    // Then
    expect(measure).toHaveBeenCalledTimes(plan.length - 1);
  });

  it('stops before its time is over', async () => {
    expect(await run(async () => Promise.resolve(ScenarioMeter.refuse([])), 0.1)).toBe(
      'out of time',
    );

    expect(store.current.isComplete).toBe(false);
  });

  it('stops when memory gets short', async () => {
    // Given
    host.freeMemoryMb = 10;

    // When / Then
    expect(await run(async () => Promise.resolve(ScenarioMeter.refuse([])))).toBe(
      'too little free memory',
    );
  });

  it('goes on when one scenario fails everywhere', async () => {
    expect(await run(fail)).toBe('complete');
    expect(store.current.measurements).toHaveLength(plan.length);
  });

  it('goes on when the memory cannot be asked for', async () => {
    // Given
    const asking = jest.spyOn(host, 'readFreeMemoryMb').mockRejectedValueOnce(new Error('lost'));

    // When / Then
    expect(await run(async () => Promise.resolve(ScenarioMeter.refuse([])))).toBe('complete');
    expect(store.current.measurements).toHaveLength(plan.length);
    asking.mockRestore();
  });

  it('tries all failures again when a run goes on', async () => {
    // Given
    const names = ['text', 'not-found', 'json-10kb'];

    const failed = RunPlan.build({
      scenarios: ScenarioCatalog.select(names),
      targets: [TargetCatalog.find('express')],
      rounds: 5,
      seed: 1,
    });

    for (const { scenario, target, round } of failed) {
      // oxlint-disable-next-line no-await-in-loop -- the file takes one after the other
      await store.add(
        LabResults.buildMeasurement({
          scenario: scenario.name,
          target: target.name,
          round,
          problems: ['it does not start'],
        }),
      );
    }

    const measure = jest.fn(fail);

    // When / Then
    expect(await run(measure, Number.POSITIVE_INFINITY, failed)).toBe('complete');
    expect(measure).toHaveBeenCalledTimes(15);
  });

  it('stops when nothing works any more', async () => {
    // Given
    const everything = RunPlan.build({
      scenarios: ScenarioCatalog.select(['text', 'not-found', 'json-10kb']),
      targets: ['express', 'fastify', 'hono', 'elysia'].map((name) => TargetCatalog.find(name)),
      rounds: 1,
      seed: 1,
    });

    // When / Then
    expect(await run(fail, Number.POSITIVE_INFINITY, everything)).toBe('too many failures');
    expect(store.current.measurements).toHaveLength(9);
  });
});
