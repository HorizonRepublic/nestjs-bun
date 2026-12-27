import type { Server, ServerWebSocket } from 'bun';

import { ChildProcesses } from '../../process/child-processes.ts';
import { GreetingServer } from '../../testing/greeting-server.ts';
import type { ClientJob } from '../../types/load.ts';
import { LoadDrivers } from '../load-drivers.ts';
import { LoadWorker } from '../load-worker.ts';

type Answer = (message: string) => string;

const { host } = GreetingServer;
const topic = 'all';

const answerRight: Answer = (message) => message;
const answerWrong: Answer = () => 'something else';

const send = (socket: ServerWebSocket, server: Server<undefined>, text: string): void => {
  if (text.includes('broadcast')) server.publish(topic, text);
  else socket.send(text);
};

/** Enough of a gateway for the clients of the load, with the handshake of Socket.IO. */
const startGateway = (answer: Answer): Server<undefined> => {
  const server: Server<undefined> = Bun.serve({
    hostname: host,
    port: 0,
    fetch: (request) => (server.upgrade(request) ? undefined : new Response(null, { status: 400 })),
    websocket: {
      open: (socket): void => {
        socket.subscribe(topic);
      },
      message: (socket, message): void => {
        send(socket, server, answer(String(message)));
      },
    },
  });

  return server;
};

const startSocketIo = (): Server<undefined> => {
  const server: Server<undefined> = Bun.serve({
    hostname: host,
    port: 0,
    fetch: (request) => (server.upgrade(request) ? undefined : new Response(null, { status: 400 })),
    websocket: {
      open: (socket): void => {
        socket.send('0{"sid":"a"}');
      },
      message: (socket, message): void => {
        socket.send(message === '40' ? '40{"sid":"b"}' : message);
      },
    },
  });

  return server;
};

describe('Loads of clients', () => {
  const children = new ChildProcesses();
  let server: Server<undefined>;

  const build = (changes: Partial<ClientJob>): ClientJob => ({
    kind: 'clients',
    host,
    port: server.port ?? 0,
    protocol: 'websocket',
    action: 'echo',
    clients: 3,
    maxConnections: 50,
    ...changes,
  });

  afterEach(async () => {
    children.killAll();
    await server.stop(true);
  });

  it.each(['echo', 'broadcast', 'connect'] as const)(
    'counts right answers to %s',
    async (action) => {
      // Given
      server = startGateway(answerRight);

      const sut = LoadDrivers.create(build({ action }));

      await sut.open();

      // When
      const { errors, operations, problems } = await sut.run(50);

      // Then
      expect(problems).toEqual([]);
      expect(errors).toBe(0);
      expect(operations).toBeGreaterThan(0);
    },
  );

  it.each(['echo', 'connect'] as const)('counts no wrong answer to %s', async (action) => {
    // Given
    server = startGateway(answerWrong);

    const sut = LoadDrivers.create(build({ action }));

    await sut.open();

    // When
    const { errors, operations } = await sut.run(50);

    // Then
    expect(operations).toBe(0);
    expect(errors).toBeGreaterThan(0);
  });

  it('asks every quiet client for a sign of life in the end', async () => {
    // Given
    server = startGateway(answerRight);

    const sut = LoadDrivers.create(build({ action: 'idle' }));

    await sut.open();
    await sut.run(10);

    // When / Then
    expect(await sut.finish()).toEqual([]);
  });

  it('does not wait for quiet clients that are gone', async () => {
    // Given
    server = startGateway(answerRight);

    const sut = LoadDrivers.create(build({ action: 'idle' }));

    await sut.open();
    await server.stop(true);
    await sut.run(50);

    // When
    const startedAt = performance.now();
    const problems = await sut.finish();

    // Then
    expect(problems.join()).toContain('the server closed a socket');
    expect(performance.now() - startedAt).toBeLessThan(1000);
  });

  it('speaks Socket.IO from a process of its own', async () => {
    // Given
    server = startSocketIo();

    const limits = { cores: null, nice: null, memoryMb: null };
    const sut = new LoadWorker({ children, limits, threads: 1 });

    await sut.open(build({ protocol: 'socket.io' }));

    // When
    const { errors, operations } = await sut.run(50);

    // Then
    expect(errors).toBe(0);
    expect(operations).toBeGreaterThan(0);
    expect(await sut.finish()).toEqual([]);
  });

  it('tells at once why a process did not start', async () => {
    // Given
    server = startGateway(answerRight);

    const limits = { cores: null, nice: null, memoryMb: null };
    const sut = new LoadWorker({ children, limits, threads: 1 });

    // When
    const opening = sut.open(build({}));

    children.killAll();

    // Then
    await expect(opening).rejects.toThrow('it ended with the code');
  });
});
