import type { Server } from 'bun';

import { LatencyHistogram } from '../../math/latency-histogram.ts';
import { GreetingServer } from '../../testing/greeting-server.ts';
import type { HttpJob } from '../../types/load.ts';
import { HttpLoad } from '../http-load.ts';
import { HttpRequestWriter } from '../http-request-writer.ts';

const { host, text } = GreetingServer;

const givenLoad = async (
  server: Server<undefined>,
  changes: Partial<HttpJob> = {},
): Promise<HttpLoad> => {
  const port = server.port ?? 0;

  const sut = new HttpLoad({
    kind: 'http',
    host,
    port,
    request: HttpRequestWriter.write({ method: 'GET', path: '/', headers: {} }, host, port),
    expectedStatus: 200,
    expectedBody: Buffer.from(text),
    connections: 2,
    pipelining: 1,
    rate: null,
    ...changes,
  });

  await sut.open();

  return sut;
};

describe('HttpLoad', () => {
  let server: Server<undefined>;

  afterEach(async () => {
    await server.stop(true);
  });

  it('counts right answers at full speed', async () => {
    // Given
    server = GreetingServer.start();

    const sut = await givenLoad(server, { pipelining: 4 });

    // When
    const counts = await sut.run(100);

    // Then
    expect(counts.errors).toBe(0);
    expect(counts.operations).toBeGreaterThan(10);
    expect(counts.seconds).toBeCloseTo(0.1, 1);
  });

  it('sends as many requests as the rate asks for', async () => {
    // Given
    server = GreetingServer.start();

    const sut = await givenLoad(server, { rate: 500 });

    // When
    const { operations, errors } = await sut.run(200);

    // Then
    expect(errors).toBe(0);
    expect(operations).toBeGreaterThanOrEqual(95);
    expect(operations).toBeLessThanOrEqual(100);
  });

  it('uses every connection in turn at a low rate, as servers close silent ones', async () => {
    // Given
    const clientPorts: (number | undefined)[] = [];

    server = GreetingServer.start((_count, clientPort) => {
      clientPorts.push(clientPort);

      return new Response(text);
    });

    const sut = await givenLoad(server, { rate: 100, connections: 5 });

    // When
    await sut.run(200);

    // Then
    expect(new Set(clientPorts.slice(0, 5)).size).toBe(5);
    expect(clientPorts.slice(5, 10)).toEqual(clientPorts.slice(0, 5));
  });

  it('counts the time that a request waits for a free connection', async () => {
    // Given: the first answer holds the only connection
    server = GreetingServer.start(async (count) => {
      if (count === 1) await Bun.sleep(100);

      return new Response(text);
    });

    const sut = await givenLoad(server, { rate: 100, connections: 1 });

    // When
    const { histogram } = await sut.run(150);

    // Then: those due during the pause were late as well, though each was answered at once
    const limit = new LatencyHistogram();

    limit.record(40_000);

    const [[lateBucket] = [Number.NaN]] = limit.export();
    const lateBuckets = histogram.filter(([bucket]) => bucket >= lateBucket);

    expect(lateBuckets.reduce((sum, [, count]) => sum + count, 0)).toBeGreaterThanOrEqual(4);
  });

  it.each([
    ['another body', (): Response => new Response('hallo'), 'another body'],
    ['another status', (): Response => new Response(text, { status: 500 }), 'the status 500'],
  ])('counts no answer with %s', async (_name, answer, problem) => {
    // Given
    server = GreetingServer.start(answer);

    const sut = await givenLoad(server);

    // When
    const { operations, errors, problems } = await sut.run(50);

    // Then
    expect(operations).toBe(0);
    expect(errors).toBeGreaterThan(0);
    expect(problems.join()).toContain(problem);
  });

  it('counts every request that a silent server owes', async () => {
    // Given
    server = GreetingServer.start(async () => {
      await Bun.sleep(20_000);

      return new Response(text);
    });

    const sut = await givenLoad(server, { rate: 100, connections: 1 });

    // When
    const { errors, problems } = await sut.run(200);

    // Then
    expect(errors).toBe(20);
    expect(problems).toEqual(['20 requests got no answer']);
  }, 10_000);

  it('gives nothing to an idle connection that the server has closed', async () => {
    // Given: the first request ends its connection, and the others go on
    let answered = 0;

    server = GreetingServer.start((count) => {
      answered++;

      return new Response(text, count === 1 ? { headers: { Connection: 'close' } } : {});
    });

    const sut = await givenLoad(server, { rate: 100, connections: 4 });

    // When
    const { errors, problems } = await sut.run(200);

    // Then
    expect(errors).toBe(1);
    expect(problems).toEqual(['the server closed the connection']);
    expect(answered).toBe(20);
  });

  it('reports connections that were lost between two phases', async () => {
    // Given
    server = GreetingServer.start(
      (count) => new Response(text, count === 1 ? { headers: { Connection: 'close' } } : {}),
    );

    const sut = await givenLoad(server, { rate: 100, connections: 4 });

    await sut.run(10);
    await Bun.sleep(50);

    // When
    const { problems } = await sut.run(50);

    // Then
    expect(problems).toEqual(['1 connections were lost before the load']);
  });

  it('tells when the server goes away', async () => {
    // Given
    server = GreetingServer.start();

    const sut = await givenLoad(server);
    const running = sut.run(200);

    // When
    await server.stop(true);

    // Then
    expect((await running).problems).toContain('the server closed the connection');
  });
});
