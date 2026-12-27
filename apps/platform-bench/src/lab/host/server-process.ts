import type { Subprocess } from 'bun';

import { ProcessStats } from '@repo/http-bench';

import { ServerBuild } from '../build/server-build.ts';
import { ServerFailedError } from '../errors/server-failed.error.ts';
import { AnswerCheck } from '../load/answer-check.ts';
import { ChildProcesses } from '../process/child-processes.ts';
import { LabFiles } from '../servers/lab-files.ts';
import type { StartRequest } from '../types/host.ts';
import { ProcessMemory } from './process-memory.ts';

/** Where a server listens. */
interface ServerPlace {
  readonly host: string;
  readonly port: number;
}

/** One running target, watched until it is stopped. */
export class ServerProcess {
  private static readonly startTimeoutMs = 20_000;
  private static readonly retryMs = 1;
  private static readonly watchEveryMs = 250;
  private static readonly keptErrorText = 2000;

  private readonly child: Subprocess<'pipe', 'ignore', 'pipe'>;
  private readonly startedAt = performance.now();
  private readonly watch: NodeJS.Timeout;
  private errorText = '';
  private sampledPeakMb = 0;
  private killedFor: string | null = null;

  public constructor(
    private readonly children: ChildProcesses,
    private readonly request: StartRequest,
    command: readonly string[],
    private readonly place: ServerPlace,
  ) {
    const fullCommand = ChildProcesses.limit(
      [...command, place.host, String(place.port)],
      request.limits,
    );

    this.child = children.track(
      Bun.spawn(fullCommand, {
        cwd: ServerBuild.outputFolder,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          [LabFiles.folderVariable]: ServerBuild.outputFolder,
        },

        // Stays open: a server whose input ends knows that nobody needs it
        stdin: 'pipe',
        stdout: 'ignore',
        stderr: 'pipe',
      }),
    );

    void this.collectErrors();

    this.watch = setInterval(() => {
      void this.watchMemory();
    }, ServerProcess.watchEveryMs);
  }

  /** Why it runs no more, or null. */
  public get exitReason(): string | null {
    if (this.killedFor !== null) return this.killedFor;

    const { exitCode, signalCode } = this.child;

    if (exitCode === null && signalCode === null) return null;

    return `it ended with ${signalCode ?? `the code ${exitCode}`}: ${this.errorText}`;
  }

  /** Asks until there is an answer; gives the milliseconds since the start of the process. */
  public async waitForAnswer(): Promise<number> {
    const { target, app, probePath } = this.request;
    const { host, port } = this.place;
    const deadline = this.startedAt + ServerProcess.startTimeoutMs;

    while (performance.now() < deadline) {
      if (this.exitReason !== null) throw new ServerFailedError(target, app, this.exitReason);

      // oxlint-disable-next-line no-await-in-loop -- one question after the other
      const isUp = await AnswerCheck.ask(
        { method: 'GET', path: probePath, headers: {} },
        host,
        port,
      )
        .then(() => true)
        .catch(() => false);

      if (isUp) return performance.now() - this.startedAt;

      // oxlint-disable-next-line no-await-in-loop -- not to take a core from the server
      await Bun.sleep(ServerProcess.retryMs);
    }

    throw new ServerFailedError(target, app, 'it gave no answer in time');
  }

  public async readCpuSeconds(): Promise<number> {
    return this.exitReason === null ? ProcessStats.readCpuSeconds(this.child.pid) : 0;
  }

  /** Megabytes now and at the highest point so far. */
  public async readMemory(): Promise<{ currentMb: number; peakMb: number }> {
    if (this.exitReason !== null) return { currentMb: 0, peakMb: this.sampledPeakMb };

    const { currentMb, peakMb } = await ProcessMemory.read(this.child.pid);

    this.sampledPeakMb = Math.max(this.sampledPeakMb, peakMb ?? currentMb);

    return { currentMb, peakMb: this.sampledPeakMb };
  }

  public async stop(): Promise<void> {
    clearInterval(this.watch);
    await this.children.stop(this.child);
  }

  private async watchMemory(): Promise<void> {
    const limit = this.request.limits.memoryMb;
    const reading = await this.readMemory().catch(() => null);

    if (limit === null || reading === null) return;

    // NaN for a process that is just ending
    if (Number.isNaN(reading.currentMb) || reading.currentMb <= limit) return;

    this.killedFor = `it took more than the ${limit} MB that it may`;
    this.child.kill('SIGKILL');
  }

  private async collectErrors(): Promise<void> {
    const decoder = new TextDecoder();

    for await (const part of this.child.stderr) {
      this.errorText = `${this.errorText}${decoder.decode(part)}`.slice(
        -ServerProcess.keptErrorText,
      );
    }
  }
}
