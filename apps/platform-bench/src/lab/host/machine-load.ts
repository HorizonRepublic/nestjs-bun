import { readFile } from 'node:fs/promises';
import { cpus, loadavg } from 'node:os';

import { ProcessStats } from '@repo/http-bench';

import type { MachineCpu } from '../types/host.ts';

/** What the whole machine does, whoever asks for it. */
export abstract class MachineLoad {
  private static readonly msPerSecond = 1000;
  private static readonly kilobytesPerMegabyte = 1024;
  private static readonly isLinux = process.platform === 'linux';

  public static async readCpu(): Promise<MachineCpu> {
    if (!MachineLoad.isLinux) return MachineLoad.sumCores();

    const [stat, ticksPerSecond] = await Promise.all([
      readFile('/proc/stat', 'utf8'),
      ProcessStats.readTicksPerSecond(),
    ]);

    return MachineLoad.parseStat(stat, ticksPerSecond);
  }

  /** From the first line of `/proc/stat`; time of guests is part of that of users. */
  public static parseStat(stat: string, ticksPerSecond: number): MachineCpu {
    const [line = ''] = stat.split('\n');

    const [user = 0, nice = 0, system = 0, idle = 0, wait = 0, irq = 0, softIrq = 0, steal = 0] =
      line
        .trim()
        .split(/\s+/)
        .slice(1)
        .map((ticks) => Number(ticks) / ticksPerSecond);

    const busy = user + nice + system + irq + softIrq;

    return { busy, steal, total: busy + idle + wait + steal };
  }

  /** Memory that a new process could get; null where the system has no such number. */
  public static async readFreeMemoryMb(): Promise<number | null> {
    if (!MachineLoad.isLinux) return null;

    const info = await readFile('/proc/meminfo', 'utf8');
    const kilobytes = /^MemAvailable:\s+(\d+) kB/m.exec(info)?.[1];

    return kilobytes === undefined ? null : Number(kilobytes) / MachineLoad.kilobytesPerMegabyte;
  }

  public static readLoadAverage(): number {
    return loadavg()[0] ?? 0;
  }

  private static sumCores(): MachineCpu {
    let busy = 0;
    let total = 0;

    for (const { times } of cpus()) {
      const active = times.user + times.nice + times.sys + times.irq;

      busy += active / MachineLoad.msPerSecond;
      total += (active + times.idle) / MachineLoad.msPerSecond;
    }

    return { busy, total, steal: null };
  }
}
