// oxlint-disable no-await-in-loop -- measurements run one at a time, or they would skew each other
import type { Subprocess } from 'bun';

import { PortInUseError } from './errors/port-in-use.error.ts';
import { ServerNotListeningError } from './errors/server-not-listening.error.ts';
import { readCpuSeconds, readRssMb } from './process-stats.ts';
import type { BenchConfig, BenchRoute, BenchTarget, LoadGenerator } from './types/config.ts';
import type { BenchSample, BenchSamples } from './types/result.ts';
import { runWrk } from './wrk.ts';

const startupTimeoutMs = 10_000;
const shutdownTimeoutMs = 2000;

/** Measures every target on every route, one server at a time, for the configured rounds. */
export const runBenchmark = async (
  config: BenchConfig,
  generateLoad: LoadGenerator = runWrk,
): Promise<BenchSamples> => {
  const samples: BenchSamples = new Map();

  for (let round = 1; round <= config.rounds; round++) {
    for (const target of config.targets) {
      const routeSamples = await measureTarget(config, target, generateLoad);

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
};

const measureTarget = async (
  config: BenchConfig,
  target: BenchTarget,
  generateLoad: LoadGenerator,
): Promise<Map<string, BenchSample>> => {
  // Anything already on the port would be measured in place of the target
  if (await isAnswering(config)) throw new PortInUseError(config.port);

  const server = Bun.spawn(target.command, {
    cwd: config.workingDirectory,
    stdout: 'ignore',
    stderr: 'inherit',
  });

  const results = new Map<string, BenchSample>();

  try {
    await waitUntilListening(target.name, config, server);

    for (const route of config.routes) {
      const sample = await measureRoute(config, route, server.pid, generateLoad);

      results.set(route.name, sample);
    }
  } finally {
    await stop(server);
  }

  return results;
};

const isAnswering = (config: BenchConfig): Promise<boolean> =>
  fetch(`http://${config.host}:${config.port}/`).then(
    () => true,
    () => false,
  );

const waitUntilListening = async (
  target: string,
  config: BenchConfig,
  server: Subprocess,
): Promise<void> => {
  const deadline = Date.now() + startupTimeoutMs;

  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new ServerNotListeningError(
        target,
        config.port,
        `it exited with code ${server.exitCode}`,
      );
    }

    if (await isAnswering(config)) return;

    await Bun.sleep(50);
  }

  throw new ServerNotListeningError(target, config.port, `no answer within ${startupTimeoutMs} ms`);
};

const measureRoute = async (
  config: BenchConfig,
  route: BenchRoute,
  pid: number,
  generateLoad: LoadGenerator,
): Promise<BenchSample> => {
  const wrkOptions = {
    url: `http://${config.host}:${config.port}${route.path}`,
    threads: config.threads,
    connections: config.connections,
    script: route.script,
  };

  await generateLoad({ ...wrkOptions, duration: config.warmup });

  const cpuBefore = await readCpuSeconds(pid);
  const result = await generateLoad({ ...wrkOptions, duration: config.duration });
  const cpuAfter = await readCpuSeconds(pid);
  const rssMb = await readRssMb(pid);
  const cpuUsPerRequest = ((cpuAfter - cpuBefore) * 1_000_000) / result.requests;

  return { ...result, cpuUsPerRequest, rssMb };
};

const stop = async (server: Subprocess): Promise<void> => {
  server.kill('SIGTERM');
  await Promise.race([server.exited, Bun.sleep(shutdownTimeoutMs)]);
  server.kill('SIGKILL');

  // The next target binds the same port, so the old process must be gone
  await server.exited;
};
