import type { Server } from 'bun';

import { ChildProcesses } from '../../process/child-processes.ts';
import { GreetingServer } from '../../testing/greeting-server.ts';
import { LoadWorker } from '../load-worker.ts';

describe('LoadWorker', () => {
  const children = new ChildProcesses();
  let server: Server<undefined>;

  afterEach(async () => {
    children.killAll();
    await server.stop(true);
  });

  it('does not wait for ever for a handshake that never ends', async () => {
    // Given: sockets open, but nobody speaks Socket.IO
    const { host } = GreetingServer;

    server = Bun.serve({
      hostname: host,
      port: 0,
      fetch: (request, upgrading) =>
        upgrading.upgrade(request) ? undefined : new Response(GreetingServer.text),
      websocket: { message: () => undefined },
    });

    const place = { children, limits: { cores: null, nice: null, memoryMb: null }, threads: 1 };
    const sut = new LoadWorker(place, 300);

    // When
    const opening = sut.open({
      kind: 'clients',
      host,
      port: server.port ?? 0,
      protocol: 'socket.io',
      action: 'idle',
      clients: 1,
      maxConnections: 1,
    });

    // Then
    await expect(opening).rejects.toThrow('no reply to "open" in time');
  }, 20_000);
});
