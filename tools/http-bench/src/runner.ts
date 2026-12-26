// oxlint-disable no-await-in-loop -- measurements run one at a time, or they would skew each other
import type { Subprocess } from 'bun';

import { PortInUseError } from './errors/port-in-use.error.ts';
import { ServerNotListeningError } from './errors/server-not-listening.error.ts';
import { ProcessStats } from './process-stats.ts';
import type { BenchConfig, BenchRoute, BenchTarget, LoadGenerator } from './types/config.ts';
import type { BenchSample, BenchSamples } from './types/result.ts';
import { Wrk } from './wrk.ts';

/** Measures every target on every route, one server at a time. */
export abstract class BenchRunner {
  private static readonly startupTimeoutMs = 10_000;
  private static readonly startupPollMs = 50;
  private static readonly shutdownTimeoutMs = 2000;
  private static readonly microsecondsPerSecond = 1_000_000;

  /** Runs the configured rounds; `generateLoad` is wrk unless a test replaces it. */
  public static async run(
    config: BenchConfig,
    generateLoad: LoadGenerator = (options) => Wrk.run(options),
  ): Promise<BenchSamples> {
    const samples: BenchSamples = new Map();

    for (let round = 1; round <= config.rounds; round++) {
      for (const target of config.targets) {
        const routeSamples = await BenchRunner.measureTarget(config, target, generateLoad);

        for (const [route, sample] of routeSamples) {
          const byRoute = samples.get(target.name) ?? new Map<string, BenchSample[]>();
          const previousSamples = byRoute.get(route) ?? [];

          byRoute.set(route, [...previousSamples, sample]);
          samples.set(target.name, byRoute);
          console.error(`round ${round} ${target.name} ${route} ${JSON.stringify(sample)}`);
        }
      }
    }

    return samples;
  }

  private static async measureTarget(
    config: BenchConfig,
    target: BenchTarget,
    generateLoad: LoadGenerator,
  ): Promise<Map<string, BenchSample>> {
    // Anything already on the port would be measured in place of the target
    if (await BenchRunner.isAnswering(config)) throw new PortInUseError(config.port);

    const server = Bun.spawn(target.command, {
      cwd: config.workingDirectory,
      stdout: 'ignore',
      stderr: 'inherit',
    });

    const results = new Map<string, BenchSample>();

    try {
      await BenchRunner.waitUntilListening(target.name, config, server);

      for (const route of config.routes) {
        const sample = await BenchRunner.measureRoute(config, route, server.pid, generateLoad);

        results.set(route.name, sample);
      }
    } finally {
      await BenchRunner.stop(server);
    }

    return results;
  }

  private static isAnswering(config: BenchConfig): Promise<boolean> {
    const url = BenchRunner.buildUrl(config, '/');

    // A server may accept the connection and never answer
    return fetch(url, { signal: AbortSignal.timeout(BenchRunner.startupTimeoutMs) }).then(
      () => true,
      () => false,
    );
  }

  private static async waitUntilListening(
    target: string,
    config: BenchConfig,
    server: Subprocess,
  ): Promise<void> {
    const { startupTimeoutMs, startupPollMs } = BenchRunner;
    const deadline = Date.now() + startupTimeoutMs;

    while (Date.now() < deadline) {
      if (server.exitCode !== null) {
        const reason = `it exited with code ${server.exitCode}`;

        throw new ServerNotListeningError(target, config.port, reason);
      }

      if (await BenchRunner.isAnswering(config)) return;

      await Bun.sleep(startupPollMs);
    }

    throw new ServerNotListeningError(
      target,
      config.port,
      `no answer within ${startupTimeoutMs} ms`,
    );
  }

  private static async measureRoute(
    config: BenchConfig,
    route: BenchRoute,
    pid: number,
    generateLoad: LoadGenerator,
  ): Promise<BenchSample> {
    const wrkOptions = {
      url: BenchRunner.buildUrl(config, route.path),
      threads: config.threads,
      connections: config.connections,
      headers: route.headers ?? {},
      script: route.script,
    };

    await generateLoad({ ...wrkOptions, duration: config.warmup });

    const cpuBefore = await ProcessStats.readCpuSeconds(pid);
    const result = await generateLoad({ ...wrkOptions, duration: config.duration });
    const cpuAfter = await ProcessStats.readCpuSeconds(pid);
    const rssMb = await ProcessStats.readRssMb(pid);
    const cpuMicroseconds = (cpuAfter - cpuBefore) * BenchRunner.microsecondsPerSecond;

    return { ...result, cpuUsPerRequest: cpuMicroseconds / result.requests, rssMb };
  }

  private static buildUrl(config: BenchConfig, path: string): string {
    return `http://${config.host}:${config.port}${path}`;
  }

  private static async stop(server: Subprocess): Promise<void> {
    server.kill('SIGTERM');
    await Promise.race([server.exited, Bun.sleep(BenchRunner.shutdownTimeoutMs)]);
    server.kill('SIGKILL');

    // The next target binds the same port, so the old process must be gone
    await server.exited;
  }
}
