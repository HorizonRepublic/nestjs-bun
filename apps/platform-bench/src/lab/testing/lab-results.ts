import { LabArguments } from '../cli/lab-arguments.ts';
import type { LabOptions } from '../types/options.ts';
import type { LabResult, Measurement, MetricValues, SideReport } from '../types/result.ts';

/** Files of runs for tests. */
export abstract class LabResults {
  public static readonly scenario = 'json-small';
  public static readonly target = 'bun-adapter';

  public static readonly side: SideReport = {
    machine: {
      system: 'Some Linux',
      kernel: '6.1',
      architecture: 'x64',
      cpu: 'Some CPU',
      logicalCores: 4,
      memoryMb: 8192,
      governor: 'performance',
      virtualisation: 'no hypervisor seen',
      cpuLimit: 'max',
      memoryLimit: 'max',
      openFilesLimit: '65536',
    },
    software: {
      commit: 'abc',
      hasLocalChanges: false,
      bun: '1',
      node: null,
      packages: { helmet: '9.0.0' },
    },
  };

  public static buildOptions(...args: readonly string[]): LabOptions {
    return LabArguments.parse('run', args).options;
  }

  public static buildMeasurement(changes: Partial<Measurement> = {}): Measurement {
    return {
      scenario: LabResults.scenario,
      target: LabResults.target,
      round: 1,
      position: 1,
      startedAt: '2026-01-01T00:00:00.000Z',
      tookMs: 1,
      generator: { name: 'wrk', version: '4' },
      values: {},
      noise: { stealPercent: 0, foreignPercent: 0, generatorPercent: 0, loadAverage: 0 },
      problems: [],
      warnings: [],
      ...changes,
    };
  }

  /** A run of one scenario; each list holds the values of a target by round. */
  public static build(
    byTarget: Readonly<Record<string, readonly MetricValues[]>>,
    changes: Partial<LabResult> = {},
  ): LabResult {
    return {
      format: 1,
      startedAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T01:00:00.000Z',
      isComplete: true,
      commandLine: 'run',
      options: LabResults.buildOptions(),
      server: LabResults.side,
      load: LabResults.side,
      scenarios: [
        {
          name: LabResults.scenario,
          group: 'basics',
          about: 'GET something',
          load: '64 connections',
          packages: ['helmet'],
        },
      ],
      targets: Object.keys(byTarget).map((name) => ({ name, about: name })),
      skipped: [],
      measurements: Object.entries(byTarget).flatMap(([target, rounds]) =>
        rounds.map((values, index) =>
          LabResults.buildMeasurement({ target, round: index + 1, values }),
        ),
      ),
      ...changes,
    };
  }
}
