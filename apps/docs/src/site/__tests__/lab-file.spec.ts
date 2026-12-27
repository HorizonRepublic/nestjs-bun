import { InvalidBenchmarkError } from '../errors/invalid-benchmark.error.ts';
import { LabFile } from '../lab-file.ts';

const measure = (throughput: number, problems: string[] = []): object => ({
  scenario: 'text',
  target: 'express',
  generator: { name: 'wrk', version: '4.2.0', path: '/usr/bin/wrk' },
  values: { throughput, p50Us: 1 },
  problems,
});

const machine = {
  system: 'Linux',
  kernel: '6.8.0',
  cpu: 'A CPU',
  logicalCores: 4,
  memoryMb: 7941,
  governor: 'performance',
};

const software = {
  commit: 'abc',
  bun: '1.5.0 (9749a871a)',
  node: null,
  packages: { '@nestjs/core': '12.7.6', fastify: '5.12.10' },
};

const buildResult = (
  isComplete: boolean,
  measurements: object[],
  loadMachine = machine,
): object => ({
  startedAt: '2026-12-27T00:00:00.000Z',
  isComplete,
  options: {
    rounds: 3,
    warmupMs: 4000,
    durationMs: 6000,
    serverLimits: { cores: '0-1' },
    loadLimits: { cores: null },
  },
  server: { machine, software },
  load: { machine: loadMachine, software },
  scenarios: [{ name: 'text', group: 'basics', about: '', load: '' }],
  measurements,
});

describe('LabFile', () => {
  it('keeps the median, the lowest and the highest valid round', () => {
    // Given
    const result = buildResult(true, [
      measure(300),
      measure(100),
      measure(200),
      measure(9000, ['a wrong answer']),
    ]);

    // When
    const sut = LabFile.condense(result, false);

    // Then
    expect(sut.scenarios[0]?.targets).toEqual({
      express: { throughput: [200, 100, 300] },
    });

    expect(sut).toMatchObject({ isSample: false, bun: '1.5.0', nest: '12.7.6', loadSeconds: 6 });
  });

  it('keeps what the run was made with', () => {
    // Given
    const result = buildResult(true, [measure(1), measure(2)]);

    // When
    const sut = LabFile.condense(result, true);

    // Then
    expect(sut).toMatchObject({
      isSample: true,
      machine: { cpu: 'A CPU', cores: 4, memoryMb: 7941, system: 'Linux', kernel: '6.8.0' },
      loadMachine: null,
      serverCores: '0-1',
      loadCores: null,
      generators: [{ name: 'wrk', version: '4.2.0' }],
      express: null,
      fastify: '5.12.10',
    });
  });

  it('names the machine of the load when it is another one', () => {
    // Given
    const result = buildResult(true, [measure(1)], { ...machine, cpu: 'Another CPU' });

    // When
    const sut = LabFile.condense(result, false);

    // Then
    expect(sut.loadMachine?.cpu).toBe('Another CPU');
  });

  it('refuses a run that has not ended', () => {
    // Given
    const result = buildResult(false, [measure(1)]);

    // When
    const condense = (): unknown => LabFile.condense(result, false);

    // Then
    expect(condense).toThrow(InvalidBenchmarkError);
  });
});
