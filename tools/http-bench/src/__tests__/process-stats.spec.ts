import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ProcessStats } from '../process-stats.ts';

describe('ProcessStats.parseProcStatCpuSeconds', () => {
  it('adds user and system ticks and converts them to seconds', () => {
    // Given: utime 250 and stime 50 ticks
    const stat = '4242 (bun) S 1 4242 4242 0 -1 4194560 100 0 0 0 250 50 0 0 20 0 8 0 1000 0 0';

    // When / Then
    expect(ProcessStats.parseProcStatCpuSeconds(stat, 100)).toBe(3);
  });

  it('is not confused by spaces and parentheses in the command name', () => {
    // Given
    const stat = '4242 (bun (main) x) S 1 4242 4242 0 -1 4194560 100 0 0 0 250 50 0 0 20 0 8 0';

    // When / Then
    expect(ProcessStats.parseProcStatCpuSeconds(stat, 100)).toBe(3);
  });
});

describe('ProcessStats.parsePsCpuTime', () => {
  it.each([
    ['0:01.50', 1.5],
    ['1:02.25', 62.25],
    ['01:02:03', 3723],
  ])('reads %s as %d seconds', (time, seconds) => {
    expect(ProcessStats.parsePsCpuTime(` ${time}\n`)).toBeCloseTo(seconds);
  });
});

describe('ProcessStats.parsePsRssMb', () => {
  it('converts kilobytes to megabytes', () => {
    expect(ProcessStats.parsePsRssMb(' 76800\n')).toBe(75);
  });
});

describe('reading a live process', () => {
  it('reports CPU time that grows while the process works', async () => {
    // Given
    const cpuBefore = await ProcessStats.readCpuSeconds(process.pid);
    const busyUntil = Date.now() + 50;

    // When: keep the CPU busy for longer than one clock tick
    while (Date.now() < busyUntil) Math.sqrt(Math.random());

    // Then
    expect(await ProcessStats.readCpuSeconds(process.pid)).toBeGreaterThan(cpuBefore);
  });

  it('reads CPU time through ps on every platform', async () => {
    // When: Linux ps reports whole seconds, so a young process may show 0
    const cpuSeconds = await ProcessStats.readPsCpuSeconds(process.pid);

    // Then
    expect(Number.isFinite(cpuSeconds)).toBe(true);
    expect(cpuSeconds).toBeGreaterThanOrEqual(0);
  });

  it('reads CPU time from a /proc stat file', async () => {
    // Given: a /proc-like tree with utime 250 and stime 50 ticks
    const procRoot = await mkdtemp(join(tmpdir(), 'proc-'));
    const stat = '4242 (bun) S 1 4242 4242 0 -1 4194560 100 0 0 0 250 50 0 0 20 0 8 0';

    await mkdir(join(procRoot, '4242'));
    await Bun.write(join(procRoot, '4242', 'stat'), stat);

    // When
    const cpuSeconds = await ProcessStats.readProcCpuSeconds(4242, procRoot);

    // Then
    expect(cpuSeconds).toBeCloseTo(300 / (await ProcessStats.readTicksPerSecond()));

    await rm(procRoot, { recursive: true });
  });

  it('reports the memory of the current process', async () => {
    expect(await ProcessStats.readRssMb(process.pid)).toBeGreaterThan(1);
  });

  it('reads the clock tick rate once', async () => {
    // When
    const [first, second] = await Promise.all([
      ProcessStats.readTicksPerSecond(),
      ProcessStats.readTicksPerSecond(),
    ]);

    // Then
    expect(first).toBeGreaterThan(0);
    expect(second).toBe(first);
  });
});
