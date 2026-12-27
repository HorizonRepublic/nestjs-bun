import type { Subprocess } from 'bun';

/** Runs a file of examples/ in a process of its own, as the reader does with `bun main.ts`. */
export class RunningExample implements AsyncDisposable {
  private static readonly folder = new URL('../', import.meta.url).pathname;
  private static readonly portLine = /^@@(\d+)$/m;

  private constructor(
    private readonly process: Subprocess<'ignore', 'pipe', 'inherit'>,
    public readonly port: number,
  ) {}

  public static async start(
    file: string,
    env: Record<string, string> = {},
  ): Promise<RunningExample> {
    const { folder, portLine } = RunningExample;

    const process = Bun.spawn(
      [
        Bun.argv[0] ?? 'bun',
        `--tsconfig-override=${folder}tsconfig.json`,
        `--preload=${folder}support/free-port.ts`,
        folder + file,
      ],
      {
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'inherit',
        env: { ...Bun.env, NO_COLOR: '1', ...env },
      },
    );

    const decoder = new TextDecoder();
    const reader = process.stdout.getReader();
    let output = '';

    while (true) {
      // oxlint-disable-next-line no-await-in-loop -- one part after the other
      const { done, value } = await reader.read();

      output += decoder.decode(value);

      const port = portLine.exec(output)?.[1];

      if (port !== undefined) {
        reader.releaseLock();

        return new RunningExample(process, Number(port));
      }

      if (done) {
        throw new TypeError(`${file} has ended before it listened: ${output}`);
      }
    }
  }

  public get url(): string {
    return `http://localhost:${this.port}`;
  }

  public async fetch(path: string, init?: RequestInit): Promise<Response> {
    return fetch(this.url + path, init);
  }

  public async [Symbol.asyncDispose](): Promise<void> {
    this.process.kill();
    await this.process.exited;
  }
}
