import { readFile } from 'node:fs/promises';

// Field numbers of /proc/<pid>/stat as proc(5) counts them, from 1
const stateField = 3;
const userTimeField = 14;
const systemTimeField = 15;

// ps rounds CPU time to whole seconds on Linux, so Linux reads clock ticks from /proc
const isLinux = process.platform === 'linux';

let ticksPerSecond: Promise<number> | undefined;

/** CPU time (user + system) a process has used so far, in seconds. */
export const readCpuSeconds = (pid: number): Promise<number> =>
  isLinux ? readProcCpuSeconds(pid, '/proc') : readPsCpuSeconds(pid);

/** CPU seconds from /proc/<pid>/stat under `procRoot`. */
export const readProcCpuSeconds = async (pid: number, procRoot: string): Promise<number> => {
  // Bun.file reads /proc files as empty, because they report a size of 0
  const statLine = await readFile(`${procRoot}/${pid}/stat`, 'utf8');
  const tickRate = await readTicksPerSecond();

  return parseProcStatCpuSeconds(statLine, tickRate);
};

/** CPU seconds as ps reports them; 10 ms resolution on macOS. */
export const readPsCpuSeconds = async (pid: number): Promise<number> => {
  const psTime = await Bun.$`ps -o time= -p ${pid}`.text();

  return parsePsCpuTime(psTime);
};

/** Resident memory of a process, in megabytes. */
export const readRssMb = async (pid: number): Promise<number> => {
  const psRss = await Bun.$`ps -o rss= -p ${pid}`.text();

  return parsePsRssMb(psRss);
};

/** Clock ticks per second of /proc CPU times, read once so it does not shift the CPU readings. */
export const readTicksPerSecond = (): Promise<number> => {
  ticksPerSecond ??= Bun.$`getconf CLK_TCK`.text().then((ticks) => Number(ticks));

  return ticksPerSecond;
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
