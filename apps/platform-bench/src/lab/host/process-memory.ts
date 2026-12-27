import { readFile } from 'node:fs/promises';

import { ProcessStats } from '@repo/http-bench';

/** The memory of a process, in megabytes. */
interface MemoryReading {
  readonly currentMb: number;

  /** Kept by the kernel on Linux; null elsewhere, where only samples show it. */
  readonly peakMb: number | null;
}

/** Reads the memory of a process, without `ps` on Linux, which containers often lack. */
export abstract class ProcessMemory {
  private static readonly kilobytesPerMegabyte = 1024;

  public static async read(pid: number): Promise<MemoryReading> {
    if (process.platform !== 'linux') {
      return { currentMb: await ProcessStats.readRssMb(pid), peakMb: null };
    }

    return ProcessMemory.parseStatus(await readFile(`/proc/${pid}/status`, 'utf8'));
  }

  /** From the text of `/proc/<pid>/status`. */
  public static parseStatus(status: string): MemoryReading {
    const read = (field: string): number =>
      Number(new RegExp(`^${field}:\\s+(\\d+) kB`, 'm').exec(status)?.[1] ?? Number.NaN) /
      ProcessMemory.kilobytesPerMegabyte;

    return { currentMb: read('VmRSS'), peakMb: read('VmHWM') };
  }
}
