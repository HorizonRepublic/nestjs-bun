import { LabResults } from '../../testing/lab-results.ts';
import type { Verdict } from '../../types/comparison.ts';
import type { MetricValues } from '../../types/result.ts';
import { LabComparison } from '../lab-comparison.ts';

const { target, side } = LabResults;

const givenRounds = (key: string, values: readonly number[]): MetricValues[] =>
  values.map((value) => ({ [key]: value }));

const judge = (
  key: string,
  before: readonly number[],
  after: readonly number[],
): Verdict | undefined => {
  const [compared] = LabComparison.compare(
    LabResults.build({ [target]: givenRounds(key, before) }),
    LabResults.build({ [target]: givenRounds(key, after) }),
  );

  return compared?.verdict;
};

describe('LabComparison.compare', () => {
  it.each<[string, readonly number[], readonly number[], Verdict]>([
    ['throughput', [100, 101, 102, 103], [110, 111, 112, 113], 'better'],
    ['throughput', [110, 111, 112, 113], [100, 101, 102, 103], 'worse'],
    ['cpuUs', [10, 10.1, 10.2, 10.3], [8, 8.1, 8.2, 8.3], 'better'],
    ['throughput', [100, 101, 102, 120], [110, 111, 112, 113], 'within the spread'],
    ['throughput', [1000, 1001, 1002, 1003], [1004, 1005, 1006, 1007], 'too small'],
    ['throughput', [100, 101, 102], [200, 201, 202], 'too few rounds'],
    ['idleCpuPercent', [0, 0, 0, 0], [5, 5, 5, 6], 'worse'],
    ['idleCpuPercent', [0, 0, 0, 0], [0, 0, 0, 0], 'within the spread'],
    ['clientKb', [-9, -8, -8, -7], [4, 5, 5, 6], 'worse'],
  ])('finds %s of %j and %j %s', (key, before, after, verdict) => {
    expect(judge(key, before, after)).toBe(verdict);
  });

  it('leaves out invalid rounds and targets of one side', () => {
    // Given
    const before = LabResults.build({ [target]: givenRounds('throughput', [1]), express: [] });

    const after = LabResults.build(
      {},
      {
        targets: [{ name: target, about: '' }],
        measurements: [
          LabResults.buildMeasurement({ values: { throughput: 9 }, problems: ['wrong'] }),
        ],
      },
    );

    // When / Then
    expect(LabComparison.compare(before, after)).toEqual([]);
  });
});

describe('LabComparison.write', () => {
  const before = LabResults.build({
    [target]: givenRounds('throughput', [100, 101, 102, 103]),
    express: givenRounds('throughput', [50, 51, 52, 53]),
  });

  const after = LabResults.build({
    [target]: givenRounds('throughput', [110, 111, 112, 113]),
    express: givenRounds('throughput', [50, 51, 52, 53]),
  });

  it('shows differences, and the rest when asked', () => {
    // When
    const report = LabComparison.write(before, after, false);

    // Then
    expect(report).toContain('2 numbers compared; better: 1, within the spread: 1.');
    expect(report).toContain('| +9.9 % | better |');
    expect(report).not.toContain('| express |');
    expect(LabComparison.write(before, after, true)).toContain('| express |');
  });

  it('names the code of both sides', () => {
    // Given
    const { software } = side;
    const changed = { ...side, software: { ...software, commit: 'def', hasLocalChanges: true } };

    // When / Then
    expect(LabComparison.write(before, { ...after, server: changed }, false)).toContain(
      'Code of the servers: abc and def with local changes.',
    );
  });

  it('shows a change from 0 without a percentage', () => {
    // Given
    const quiet = LabResults.build({ [target]: givenRounds('idleCpuPercent', [0, 0, 0, 0]) });
    const busy = LabResults.build({ [target]: givenRounds('idleCpuPercent', [5, 5, 5, 5]) });

    // When / Then
    expect(LabComparison.write(quiet, busy, false)).toContain('| from 0 | worse |');
  });

  it('says so when nothing differs', () => {
    expect(LabComparison.write(before, before, false)).toContain(
      'No difference of the numbers compared is larger',
    );
  });

  it('names the numbers of a target that fails now', () => {
    // Given
    const failing = LabResults.build(
      { [target]: [], express: givenRounds('throughput', [50, 51, 52, 53]) },
      {
        measurements: [
          LabResults.buildMeasurement({ values: { throughput: 9 }, problems: ['wrong'] }),
        ],
      },
    );

    // When
    const report = LabComparison.write(before, failing, false);

    // Then
    expect(report).toContain(`json-small on ${target}, only before: per second`);
  });

  it('names targets and scenarios of one run', () => {
    // Given
    const other = LabResults.build(
      { express: givenRounds('throughput', [50, 51, 52, 53]) },
      {
        scenarios: before.scenarios.flatMap((scenario) => [
          scenario,
          { ...scenario, name: 'text' },
        ]),
      },
    );

    // When
    const report = LabComparison.write(before, other, false);

    // Then
    expect(report).toContain(`the target ${target}, only before`);
    expect(report).toContain('the scenario text, only after');
  });

  it('compares the generators of the scenarios that both have', () => {
    // Given
    const builtIn = { name: 'built-in', version: '1' };
    const echo = LabResults.buildMeasurement({ scenario: 'ws-echo', generator: builtIn });

    const more = {
      ...before,
      scenarios: before.scenarios.flatMap((scenario) => [
        scenario,
        { ...scenario, name: 'ws-echo' },
      ]),
      measurements: [...before.measurements, echo],
    };

    const other = {
      ...after,
      measurements: after.measurements.map((made) => ({ ...made, generator: builtIn })),
    };

    // When / Then
    expect(LabComparison.write(more, after, false)).not.toContain('the generator of');

    expect(LabComparison.write(more, other, false)).toContain(
      'the generator of json-small: wrk 4 and built-in 1',
    );
  });

  it('claims nothing of too few rounds', () => {
    // Given
    const slow = LabResults.build({ [target]: givenRounds('throughput', [50, 51, 52]) });

    // When
    const report = LabComparison.write(before, slow, false);

    // Then
    expect(report).toContain('No number has enough rounds to be judged.');
    expect(report).not.toContain('No difference');
  });

  it('names a scenario with another load', () => {
    // Given
    const scenarios = after.scenarios.map((scenario) => ({
      ...scenario,
      load: '128 connections',
    }));

    // When / Then
    expect(LabComparison.write(before, { ...after, scenarios }, false)).toContain(
      'the load of json-small: 64 connections and 128 connections',
    );
  });

  it('names what else is different', () => {
    // Given
    const elsewhere = {
      ...after,
      server: { ...side, machine: { ...side.machine, cpu: 'Another CPU' } },
      options: LabResults.buildOptions('--duration', '3'),
    };

    // When
    const report = LabComparison.write(before, elsewhere, false);

    // Then
    expect(report).toContain('servers, cpu: Some CPU and Another CPU');
    expect(report).toContain('the option durationMs');
  });
});
