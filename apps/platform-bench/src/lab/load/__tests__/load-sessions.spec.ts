import type { Server } from 'bun';

import { ChildProcesses } from '../../process/child-processes.ts';
import { GreetingServer } from '../../testing/greeting-server.ts';
import { HttpRequestWriter } from '../http-request-writer.ts';
import { LoadSessions } from '../load-sessions.ts';

const { host, text } = GreetingServer;

describe('LoadSessions.openRated', () => {
  const children = new ChildProcesses();
  let server: Server<undefined>;

  afterEach(async () => {
    children.killAll();
    await server.stop(true);
  });

  it('opens no connection that would rest for longer than a second', async () => {
    // Given
    const clientPorts = new Set<number | undefined>();

    server = GreetingServer.start((_count, clientPort) => {
      clientPorts.add(clientPort);

      return new Response(text);
    });

    const port = server.port ?? 0;

    const sut = await LoadSessions.create('built-in', {
      children,
      limits: { cores: null, nice: null, memoryMb: null },
      threads: 2,
    });

    const job = {
      kind: 'http',
      host,
      port,
      request: HttpRequestWriter.write({ method: 'GET', path: '/', headers: {} }, host, port),
      expectedStatus: 200,
      expectedBody: Buffer.from(text),
      connections: 64,
      pipelining: 1,
      rate: null,
    } as const;

    const session = sut.openRated(job, 4);

    // When: twelve requests, so each of four connections is used again
    await session.open();

    const { problems } = await session.run(3000);

    // Then
    expect(problems).toEqual([]);
    expect(clientPorts.size).toBe(4);
  }, 20_000);
});
