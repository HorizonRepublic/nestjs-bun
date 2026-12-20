import { ExampleNotListeningError } from '../errors/example-not-listening.error.ts';
import type { RunningExample } from '../types/running-example.ts';

/** Starts the example as a separate process, JIT or AOT, and talks to it over HTTP only. */
export abstract class ExampleServer {
  public static readonly projectRoot: string = `${import.meta.dir}/../..`;
  public static readonly jitCommand: readonly string[] = ['bun', 'src/main.ts'];

  /** Where the build target writes the AOT executable. */
  public static readonly aotCommand: readonly string[] = [
    `${ExampleServer.projectRoot}/../../dist/apps/platform-example/platform-example`,
  ];

  /** Runs `command` on a free port and waits for its first answer. */
  public static async start(command: readonly string[]): Promise<RunningExample> {
    const startedAt = performance.now();

    const process = Bun.spawn([...command], {
      cwd: ExampleServer.projectRoot,
      env: { ...Bun.env, PORT: '0' },
      stdout: 'pipe',
      stderr: 'inherit',
    });

    const origin = await ExampleServer.readFirstLine(process.stdout);

    if (!origin.startsWith('http')) throw new ExampleNotListeningError(command);

    await fetch(origin);

    const stop = async (): Promise<void> => {
      process.kill();
      await process.exited;
    };

    return { origin, pid: process.pid, startupMs: performance.now() - startedAt, stop };
  }

  private static async readFirstLine(stream: ReadableStream<Uint8Array>): Promise<string> {
    const decoder = new TextDecoder();
    let text = '';

    for await (const chunk of stream) {
      text += decoder.decode(chunk, { stream: true });

      if (text.includes('\n')) break;
    }

    return text.split('\n')[0]?.trim() ?? '';
  }
}
