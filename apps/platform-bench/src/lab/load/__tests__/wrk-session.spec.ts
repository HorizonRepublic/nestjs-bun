import type { Server } from 'bun';

import { ChildProcesses } from '../../process/child-processes.ts';
import { GreetingServer } from '../../testing/greeting-server.ts';
import { HttpRequestWriter } from '../http-request-writer.ts';
import { WrkSession } from '../wrk-session.ts';

const { host, text } = GreetingServer;

describe('WrkSession.finish', () => {
  const children = new ChildProcesses();
  let server: Server<undefined>;

  afterEach(async () => {
    children.killAll();
    await server.stop(true);
  });

  it('finds requests that are never answered, of which wrk says nothing', async () => {
    // Given
    server = GreetingServer.start((count) =>
      count % 100 === 0 ? Promise.withResolvers<Response>().promise : new Response(text),
    );

    const request = { method: 'GET', path: '/', headers: {} } as const;
    const port = server.port ?? 0;

    const sut = new WrkSession(
      request,
      {
        kind: 'http',
        host,
        port,
        request: HttpRequestWriter.write(request, host, port),
        expectedStatus: 200,
        expectedBody: Buffer.from(text),
        connections: 2,
        pipelining: 1,
        rate: null,
      },
      { children, limits: { cores: null, nice: null, memoryMb: null }, threads: 1 },
    );

    // When / Then
    expect(await sut.finish()).toEqual(['2 requests got no answer']);
  }, 20_000);
});
