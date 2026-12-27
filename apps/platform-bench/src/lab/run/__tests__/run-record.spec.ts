import { ScenarioCatalog } from '../../catalog/scenario-catalog.ts';
import { LabResults } from '../../testing/lab-results.ts';
import type { SideReport } from '../../types/result.ts';
import { RunRecord } from '../run-record.ts';

const { side } = LabResults;

describe('RunRecord', () => {
  it.each([
    ['json-small', [], '64 connections at full load, then 1000 requests per second'],
    ['json-small', ['--connections', '8', '--rate', '50'], '8 connections at full load, then 50'],
    ['not-found', [], '64 connections at full load'],
    ['ws-idle-10000', ['--max-clients', '500'], '500 clients'],
    ['start', [], '10 starts in each round'],
  ])('describes the load of %s with %j', (name, args, load) => {
    // When
    const { scenarios } = RunRecord.create({
      commandLine: 'run',
      options: LabResults.buildOptions(...args),
      server: side,
      load: side,
      scenarios: ScenarioCatalog.select([name]),
      targets: [],
      skipped: [],
    });

    // Then
    expect(scenarios).toEqual([
      expect.objectContaining({ name, load: expect.stringContaining(load) }),
    ]);
  });

  it('lets a run go on only with the same code and versions', () => {
    // Given
    const file = LabResults.build({});
    const edited: SideReport = { ...side, software: { ...side.software, changes: 'other' } };

    // When / Then
    expect(() => {
      RunRecord.checkResumable('run.json', file, { server: side, load: side }, false);
    }).not.toThrow();

    expect(() => {
      RunRecord.checkResumable('run.json', file, { server: edited, load: side }, false);
    }).toThrow(/cannot be used/);
  });

  it.each([
    ['governor', { governor: 'powersave' }],
    ['limit of the CPU', { cpuLimit: '100000 100000' }],
    ['limit of the memory', { memoryLimit: '1073741824' }],
  ])('lets no run go on with another %s', (_name, changes) => {
    // Given
    const other: SideReport = { ...side, machine: { ...side.machine, ...changes } };

    // When / Then
    expect(() => {
      RunRecord.checkResumable(
        'run.json',
        LabResults.build({}),
        { server: other, load: side },
        false,
      );
    }).toThrow(/cannot be used/);
  });

  it('lets a run go on only with its generator', () => {
    // Given
    const file = LabResults.build({ [LabResults.target]: [{ throughput: 1 }] });

    // When / Then
    expect(() => {
      RunRecord.checkGenerators('run.json', file, [{ name: 'wrk', version: '4' }]);
    }).not.toThrow();

    expect(() => {
      RunRecord.checkGenerators('run.json', file, [{ name: 'built-in', version: '1' }]);
    }).toThrow(/its load came from wrk 4/);
  });

  it('lets a run go on only where its servers ran', () => {
    // Given
    const sides = { server: side, load: side };
    const remote = LabResults.build({}, { commandLine: 'run --agent ... --rounds 5' });

    // When / Then
    expect(() => {
      RunRecord.checkResumable('run.json', remote, sides, false);
    }).toThrow(/name the agent again/);

    expect(() => {
      RunRecord.checkResumable('run.json', LabResults.build({}), sides, true);
    }).toThrow(/began without --agent/);

    expect(() => {
      RunRecord.checkResumable('run.json', remote, sides, true);
    }).not.toThrow();
  });
});
