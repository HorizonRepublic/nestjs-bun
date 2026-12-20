import { PortInUseError } from '../errors/port-in-use.error.ts';
import { ServerNotListeningError } from '../errors/server-not-listening.error.ts';
import { BenchRunner } from '../runner.ts';
import { Loopback } from '../testing/loopback.ts';
import type { BenchConfig, LoadGenerator } from '../types/config.ts';
import type { WrkResult } from '../types/result.ts';

const givenConfig = (port: number, command: string[]): BenchConfig => ({
  host: Loopback.host,
  port,
  workingDirectory: import.meta.dir,
  baseline: 'target',
  rounds: 1,
  warmup: '2s',
  duration: '5s',
  threads: 1,
  connections: 1,
  targets: [{ name: 'target', command }],
  routes: [{ name: 'GET /', path: '/' }],
});

const givenServerCommand = (port: number): string[] => [
  'bun',
  '-e',
  `Bun.serve({ port: ${port}, hostname: '${Loopback.host}', fetch: () => new Response('ok') })`,
];

const fakeResult: WrkResult = {
  requestsPerSecond: 1000,
  requests: 5000,
  errorResponses: 0,
  p50Us: 100,
  p99Us: 400,
};

describe('BenchRunner.run', () => {
  it('warms up, measures each route and stops the server afterwards', async () => {
    // Given
    const port = Loopback.findFreePort();
    const generateLoad = jest.fn<LoadGenerator>(() => Promise.resolve(fakeResult));

    // When
    const samples = await BenchRunner.run(
      givenConfig(port, givenServerCommand(port)),
      generateLoad,
    );

    // Then
    const [sample] = samples.get('target')?.get('GET /') ?? [];
    const durations = generateLoad.mock.calls.map(([options]) => options.duration);

    const portStillAnswers = await fetch(Loopback.buildOrigin(port)).then(
      () => true,
      () => false,
    );

    expect(durations).toEqual(['2s', '5s']);
    expect(sample).toMatchObject({ requests: 5000, requestsPerSecond: 1000 });
    expect(sample?.cpuUsPerRequest).toBeGreaterThanOrEqual(0);
    expect(sample?.rssMb).toBeGreaterThan(1);
    expect(portStillAnswers).toBe(false);
  });

  it('stops with an error when a target exits before it answers', async () => {
    // Given
    const config = givenConfig(Loopback.findFreePort(), ['bun', '-e', 'process.exit(3)']);

    // When
    const run = BenchRunner.run(config);

    // Then
    await expect(run).rejects.toThrow(ServerNotListeningError);
    await expect(run).rejects.toThrow(/exited with code 3/);
  });

  it('refuses to start while something else answers on the port', async () => {
    // Given
    const occupant = Bun.serve({ port: 0, fetch: () => new Response('occupant') });
    const config = givenConfig(occupant.port ?? 0, ['bun', '-e', '']);

    // When
    const run = BenchRunner.run(config);

    // Then
    await expect(run).rejects.toThrow(PortInUseError);

    await occupant.stop(true);
  });
});
