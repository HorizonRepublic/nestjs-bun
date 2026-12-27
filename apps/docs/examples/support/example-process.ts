import type { Subprocess } from 'bun';

interface ExampleOptions {
  readonly env?: Record<string, string>;
  /** Modules to load before the example, next to the one that chooses a free port. */
  readonly preload?: readonly string[];
}

/** An example in a process of its own, of which a spec reads the output and how it ends. */
export class ExampleProcess implements AsyncDisposable {
  private static readonly folder = new URL('../', import.meta.url).pathname;
  private static readonly portLine = /^@@(\d+)$/m;

  public output = '';
  private readonly heard = new Set<() => void>();
  private readonly read: Promise<void>;

  private constructor(
    private readonly process: Subprocess<'ignore', 'pipe', 'inherit'>,
  ) {
    this.read = this.follow();
  }

  public static async start(
    file: string,
    options: ExampleOptions = {},
  ): Promise<ExampleProcess> {
    const { folder } = ExampleProcess;
    const { env = {}, preload = [] } = options;
    const modules = [`${folder}support/free-port.ts`, ...preload];

    const example = new ExampleProcess(
      Bun.spawn(
        [
          Bun.argv[0] ?? 'bun',
          `--tsconfig-override=${folder}tsconfig.json`,
          ...modules.map((name) => `--preload=${name}`),
          folder + file,
        ],
        {
          cwd: folder,
          stdin: 'ignore',
          stdout: 'pipe',
          stderr: 'inherit',
          env: { ...Bun.env, NO_COLOR: '1', ...env },
        },
      ),
    );

    await example.waitFor(ExampleProcess.portLine);

    return example;
  }

  public get url(): string {
    return `http://localhost:${ExampleProcess.portLine.exec(this.output)?.[1]}`;
  }

  public async fetch(path: string, init?: RequestInit): Promise<Response> {
    return fetch(this.url + path, init);
  }

  /** Until the example has printed it. */
  public async waitFor(text: RegExp): Promise<void> {
    while (!text.test(this.output)) {
      // oxlint-disable-next-line no-await-in-loop -- one part after the other
      await new Promise<void>((resolve) => {
        this.heard.add(resolve);
      });

      if (this.process.exitCode !== null && !text.test(this.output)) {
        throw new TypeError(
          `The example has ended without ${text}: ${this.output}`,
        );
      }
    }
  }

  /** What the system does to stop it; gives the exit code, or null when the signal has ended it. */
  public async stop(signal: NodeJS.Signals = 'SIGTERM'): Promise<number | null> {
    this.process.kill(signal);
    await this.process.exited;
    await this.read;

    return this.process.exitCode;
  }

  public async [Symbol.asyncDispose](): Promise<void> {
    await this.stop('SIGKILL');
  }

  private async follow(): Promise<void> {
    const decoder = new TextDecoder();

    for await (const part of this.process.stdout) {
      this.output += decoder.decode(part, { stream: true });
      this.tell();
    }

    await this.process.exited;
    this.tell();
  }

  private tell(): void {
    for (const hear of this.heard) hear();

    this.heard.clear();
  }
}
