import type { HostSample } from '../../types/host.ts';
import type { LoadOutcome } from '../../types/load.ts';
import { NoiseMeter } from '../noise-meter.ts';

const before: HostSample = {
  exitReason: null,
  cpuSeconds: 1,
  memoryMb: 1,
  peakMemoryMb: 1,
  machine: { busy: 100, total: 1000, steal: 5 },
  loadAverage: 1,
};

// Ten seconds on four cores: 9 of the server, 12 of the generator, 2 of others, 1 stolen
const after: HostSample = {
  ...before,
  cpuSeconds: 10,
  machine: { busy: 123, total: 1040, steal: 6 },
};

const outcome: LoadOutcome = {
  operations: 1,
  seconds: 10,
  errors: 0,
  problems: [],
  latency: { p50: 1, p90: 1, p99: 1, p999: 1 },
  cpuSeconds: 12,
  threads: 2,
  receivedBytes: null,
};

describe('NoiseMeter.measure', () => {
  it('tells the shares of others and of the generator', () => {
    expect(NoiseMeter.measure(before, after, outcome, true)).toEqual({
      stealPercent: 2.5,
      foreignPercent: 5,
      generatorPercent: 60,
      loadAverage: 1,
    });
  });

  it('does not look for the generator on the machine of the server when it is elsewhere', () => {
    expect(NoiseMeter.measure(before, after, outcome, false).foreignPercent).toBe(35);
  });
});

describe('NoiseMeter.warn', () => {
  const quiet = { stealPercent: 0, foreignPercent: 0, generatorPercent: 50, loadAverage: 1 };

  it('has nothing against a quiet round', () => {
    expect(NoiseMeter.warn(quiet, 1, true)).toEqual([]);
  });

  it.each([
    [{ ...quiet, stealPercent: 3 }, 1, 'hypervisor'],
    [{ ...quiet, foreignPercent: 30 }, 1, 'other processes'],
    [{ ...quiet, generatorPercent: 97 }, 0.5, 'generator was at its limit'],
    [quiet, 0.5, 'neither'],
  ])('doubts %j with %d cores', (noise, cores, text) => {
    // When
    const warnings = NoiseMeter.warn(noise, cores, true);

    // Then
    expect(warnings).toEqual([expect.stringContaining(text)]);
  });
});
