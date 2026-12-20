import {
  parseProcStatCpuSeconds,
  parseProcStatusRssMb,
  parsePsCpuTime,
  parsePsRssMb,
  readCpuSeconds,
  readRssMb,
  readTicksPerSecond,
} from '../process-stats.ts';

describe('parseProcStatCpuSeconds', () => {
  it('adds user and system ticks and converts them to seconds', () => {
    // Given: utime 250 and stime 50 ticks
    const stat = '4242 (bun) S 1 4242 4242 0 -1 4194560 100 0 0 0 250 50 0 0 20 0 8 0 1000 0 0';

    // When / Then
    expect(parseProcStatCpuSeconds(stat, 100)).toBe(3);
  });

  it('is not confused by spaces and parentheses in the command name', () => {
    // Given
    const stat = '4242 (bun (main) x) S 1 4242 4242 0 -1 4194560 100 0 0 0 250 50 0 0 20 0 8 0';

    // When / Then
    expect(parseProcStatCpuSeconds(stat, 100)).toBe(3);
  });
});

describe('parsePsCpuTime', () => {
  it.each([
    ['0:01.50', 1.5],
    ['1:02.25', 62.25],
    ['01:02:03', 3723],
  ])('reads %s as %d seconds', (time, seconds) => {
    expect(parsePsCpuTime(` ${time}\n`)).toBeCloseTo(seconds);
  });
});

describe('parseProcStatusRssMb', () => {
  it('reads VmRSS in kilobytes and converts it to megabytes', () => {
    // Given
    const status = 'Name:\tbun\nVmPeak:\t  204800 kB\nVmRSS:\t   76800 kB\nThreads:\t8\n';

    // When / Then
    expect(parseProcStatusRssMb(status)).toBe(75);
  });
});

describe('parsePsRssMb', () => {
  it('converts kilobytes to megabytes', () => {
    expect(parsePsRssMb(' 76800\n')).toBe(75);
  });
});

describe('reading a live process', () => {
  it('reports CPU time that grows while the process works', async () => {
    // Given
    const cpuBefore = await readCpuSeconds(process.pid);
    const busyUntil = Date.now() + 50;

    // When: keep the CPU busy for longer than one clock tick
    while (Date.now() < busyUntil) Math.sqrt(Math.random());

    // Then
    expect(await readCpuSeconds(process.pid)).toBeGreaterThan(cpuBefore);
  });

  it('reports the memory of the current process', async () => {
    expect(await readRssMb(process.pid)).toBeGreaterThan(1);
  });

  it('reads the clock tick rate once', async () => {
    // When
    const [first, second] = await Promise.all([readTicksPerSecond(), readTicksPerSecond()]);

    // Then
    expect(first).toBeGreaterThan(0);
    expect(second).toBe(first);
  });
});
