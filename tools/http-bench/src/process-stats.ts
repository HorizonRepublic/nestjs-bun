// Linux /proc has clock-tick resolution; ps there rounds to seconds. macOS ps has 10 ms
const procRoot = '/proc';

// Field numbers of /proc/<pid>/stat as proc(5) counts them, from 1
const stateField = 3;
const userTimeField = 14;
const systemTimeField = 15;

let ticksPerSecond: Promise<number> | undefined;

/** CPU time (user + system) a process has used so far, in seconds. */
export const readCpuSeconds = async (pid: number): Promise<number> => {
  const stat = Bun.file(`${procRoot}/${pid}/stat`);

  if (await stat.exists()) {
    const tickRate = await readTicksPerSecond();
    const statLine = await stat.text();

    return parseProcStatCpuSeconds(statLine, tickRate);
  }

  const psTime = await Bun.$`ps -o time= -p ${pid}`.text();

  return parsePsCpuTime(psTime);
};

/** Resident memory of a process, in megabytes. */
export const readRssMb = async (pid: number): Promise<number> => {
  const psRss = await Bun.$`ps -o rss= -p ${pid}`.text();

  return parsePsRssMb(psRss);
};

/** CPU seconds from a /proc/<pid>/stat line: utime plus stime, fields 14 and 15. */
export const parseProcStatCpuSeconds = (stat: string, tickRate: number): number => {
  // The command name in field 2 may contain spaces, so the other fields are split after it
  const commandEnd = stat.lastIndexOf(')');
  const fieldsFromState = stat.slice(commandEnd + 2).split(' ');
  const userTicks = Number(fieldsFromState[userTimeField - stateField]);
  const systemTicks = Number(fieldsFromState[systemTimeField - stateField]);

  return (userTicks + systemTicks) / tickRate;
};

/** CPU seconds from ps `time` output such as "1:02.34" or "01:02:03". */
export const parsePsCpuTime = (time: string): number =>
  time
    .trim()
    .split(':')
    .reduce((seconds, part) => seconds * 60 + Number(part), 0);

/** Megabytes from ps `rss` output, which is in kilobytes. */
export const parsePsRssMb = (rss: string): number => Number(rss.trim()) / 1024;

/** Clock ticks per second of /proc CPU times, read once so it does not shift the CPU readings. */
export const readTicksPerSecond = (): Promise<number> => {
  ticksPerSecond ??= Bun.$`getconf CLK_TCK`.text().then((ticks) => Number(ticks));

  return ticksPerSecond;
};
