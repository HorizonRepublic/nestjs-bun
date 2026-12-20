import { readFile } from 'node:fs/promises';

/** CPU time and memory of a running process, read from /proc on Linux and from ps elsewhere. */
export abstract class ProcessStats {
  public static readonly procRoot = '/proc';

  // Field numbers of /proc/<pid>/stat as proc(5) counts them, from 1
  private static readonly stateField = 3;
  private static readonly userTimeField = 14;
  private static readonly systemTimeField = 15;

  private static readonly secondsPerMinute = 60;
  private static readonly kilobytesPerMegabyte = 1024;

  // ps rounds CPU time to whole seconds on Linux, so Linux reads clock ticks from /proc
  private static readonly isLinux = process.platform === 'linux';

  // Read once per process, so it does not shift the moments of the CPU readings
  private static ticksPerSecond: Promise<number> | undefined;

  /** CPU time (user + system) a process has used so far, in seconds. */
  public static readCpuSeconds(pid: number): Promise<number> {
    return ProcessStats.isLinux
      ? ProcessStats.readProcCpuSeconds(pid, ProcessStats.procRoot)
      : ProcessStats.readPsCpuSeconds(pid);
  }

  /** CPU seconds from /proc/<pid>/stat under `procRoot`. */
  public static async readProcCpuSeconds(pid: number, procRoot: string): Promise<number> {
    // Bun.file reads /proc files as empty, because they report a size of 0
    const statLine = await readFile(`${procRoot}/${pid}/stat`, 'utf8');
    const tickRate = await ProcessStats.readTicksPerSecond();

    return ProcessStats.parseProcStatCpuSeconds(statLine, tickRate);
  }

  /** CPU seconds as ps reports them; 10 ms resolution on macOS. */
  public static async readPsCpuSeconds(pid: number): Promise<number> {
    const psTime = await Bun.$`ps -o time= -p ${pid}`.text();

    return ProcessStats.parsePsCpuTime(psTime);
  }

  /** Resident memory of a process, in megabytes. */
  public static async readRssMb(pid: number): Promise<number> {
    const psRss = await Bun.$`ps -o rss= -p ${pid}`.text();

    return ProcessStats.parsePsRssMb(psRss);
  }

  /** Clock ticks per second of /proc CPU times. */
  public static readTicksPerSecond(): Promise<number> {
    ProcessStats.ticksPerSecond ??= Bun.$`getconf CLK_TCK`.text().then((ticks) => Number(ticks));

    return ProcessStats.ticksPerSecond;
  }

  /** CPU seconds from a /proc/<pid>/stat line: utime plus stime, fields 14 and 15. */
  public static parseProcStatCpuSeconds(stat: string, tickRate: number): number {
    const { stateField, userTimeField, systemTimeField } = ProcessStats;

    // The command name in field 2 may contain spaces, so the other fields are split after it
    const commandEnd = stat.lastIndexOf(')');
    const fieldsFromState = stat.slice(commandEnd + 2).split(' ');
    const userTicks = Number(fieldsFromState[userTimeField - stateField]);
    const systemTicks = Number(fieldsFromState[systemTimeField - stateField]);

    return (userTicks + systemTicks) / tickRate;
  }

  /** CPU seconds from ps `time` output such as "1:02.34" or "01:02:03". */
  public static parsePsCpuTime(time: string): number {
    const parts = time.trim().split(':');

    return parts.reduce(
      (seconds, part) => seconds * ProcessStats.secondsPerMinute + Number(part),
      0,
    );
  }

  /** Megabytes from ps `rss` output, which is in kilobytes. */
  public static parsePsRssMb(rss: string): number {
    return Number(rss.trim()) / ProcessStats.kilobytesPerMegabyte;
  }
}
