import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LoadFailedError } from '../errors/load-failed.error.ts';
import { ChildProcesses } from '../process/child-processes.ts';
import type { HttpJob, LoadOutcome, LoadSession } from '../types/load.ts';
import type { LabRequest } from '../types/scenario.ts';
import type { SessionPlace } from '../types/session.ts';
import type { WrkSummary } from '../types/wrk.ts';
import { BuiltInSession } from './built-in-session.ts';
import { WrkScript } from './wrk-script.ts';

/** Load at full speed by wrk, one run of it for each phase. */
export class WrkSession implements LoadSession {
  private static readonly msPerSecond = 1000;
  private static readonly microsecondsPerSecond = 1_000_000;
  private static readonly answerTimeout = '10s';
  private static readonly firstErrorStatus = 400;
  private static readonly lossCheckMs = 500;

  private folder = '';

  public constructor(
    private readonly request: LabRequest,
    private readonly job: HttpJob,
    private readonly place: SessionPlace,
  ) {}

  /** The version line of the wrk that is installed, or null when there is none. */
  public static async findVersion(): Promise<string | null> {
    // Bun would look on the PATH that the process has begun with
    const path = Bun.which('wrk', { PATH: process.env['PATH'] ?? '' });

    if (path === null) return null;

    const run = await Bun.$`${path} -v`.nothrow().quiet();
    const [line = ''] = `${run.stdout.toString()}${run.stderr.toString()}`.split('\n');

    return /^wrk (?<version>.+?) \[/.exec(line)?.groups?.['version'] ?? line;
  }

  public async open(): Promise<void> {
    const { body } = this.request;

    this.folder = await mkdtemp(join(tmpdir(), 'bench-wrk-'));

    const bodyPath = body === undefined ? null : join(this.folder, 'body');

    if (bodyPath !== null && body !== undefined) await Bun.write(bodyPath, body);

    await Bun.write(this.scriptPath, WrkScript.write(this.request, bodyPath, this.job.pipelining));
  }

  public async run(durationMs: number): Promise<LoadOutcome> {
    const { children, limits } = this.place;
    const command = ChildProcesses.limit(this.buildCommand(durationMs), limits);

    // With the environment as it is now, by which findVersion() looks for wrk too
    const child = children.track(
      Bun.spawn(command, { env: process.env, stdout: 'pipe', stderr: 'pipe' }),
    );

    const [output, errors] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);

    await child.exited;

    const summary = WrkScript.parse(output);

    if (summary === null) throw new LoadFailedError('wrk', `${output}${errors}`);

    const cpuTime = child.resourceUsage()?.cpuTime.total ?? 0;

    return this.describe(summary, Number(cpuTime) / WrkSession.microsecondsPerSecond);
  }

  /** wrk says nothing of a request that is never answered, so the built-in one looks for some. */
  public async finish(): Promise<readonly string[]> {
    const session = new BuiltInSession(this.job, this.place);

    try {
      await session.open();

      return (await session.run(WrkSession.lossCheckMs)).problems;
    } finally {
      await session.close();
    }
  }

  public async close(): Promise<void> {
    await rm(this.folder, { recursive: true, force: true });
  }

  private get scriptPath(): string {
    return join(this.folder, 'scenario.lua');
  }

  /** wrk gives every thread the same number of connections, and drops what is left over. */
  private get threads(): number {
    const { connections } = this.job;
    let threads = Math.min(this.place.threads, connections);

    while (connections % threads !== 0) threads--;

    return threads;
  }

  private buildCommand(durationMs: number): string[] {
    const { host, port, connections } = this.job;
    const seconds = Math.max(1, Math.round(durationMs / WrkSession.msPerSecond));

    return [
      'wrk',
      `-t${this.threads}`,
      `-c${connections}`,
      `-d${seconds}s`,
      '--timeout',
      WrkSession.answerTimeout,
      '-s',
      this.scriptPath,
      `http://${host}:${port}${this.request.path}`,
    ];
  }

  private describe(summary: WrkSummary, cpuSeconds: number): LoadOutcome {
    const { requests, bytes, microseconds, socketErrors, statusErrors } = summary;
    const { p50, p90, p99, p999 } = summary;

    // wrk counts every status from 400 as an error, also when it is the right answer
    const isErrorExpected = this.job.expectedStatus >= WrkSession.firstErrorStatus;
    const wrongStatuses = isErrorExpected ? requests - statusErrors : statusErrors;

    return {
      operations: requests - wrongStatuses,
      seconds: microseconds / WrkSession.microsecondsPerSecond,
      errors: socketErrors + wrongStatuses,
      problems: [
        ...(socketErrors > 0 ? [`wrk counted ${socketErrors} errors of sockets`] : []),
        ...(wrongStatuses > 0 ? [`${wrongStatuses} answers had a wrong status`] : []),
      ],
      latency: { p50, p90, p99, p999 },
      cpuSeconds,
      threads: this.threads,
      receivedBytes: bytes,
    };
  }
}
