import { UseFilters } from '@nestjs/common';
import type { ArgumentsHost, ExceptionFilter } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type {
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  WsResponse,
} from '@nestjs/websockets';

import type { Server, Socket } from 'socket.io';

import { TestingSockets } from '../src/testing/testing-sockets.ts';

const events: string[] = [];

class TellFilter implements ExceptionFilter {
  public catch(error: Error, host: ArgumentsHost): void {
    host.switchToWs().getClient<Socket>().emit('failed', error.message);
  }
}

@WebSocketGateway()
class ChatGateway implements OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit {
  @WebSocketServer()
  private readonly server!: Server;

  public afterInit(server: Server): void {
    server.use((socket, next) => {
      next(socket.handshake.auth['token'] === 'bad' ? new Error('no entry') : undefined);
    });
  }

  public handleConnection(client: Socket): void {
    events.push(`connect ${client.handshake.address}`);
  }

  public handleDisconnect(): void {
    events.push('disconnect');
  }

  public get namespaces(): Server {
    return this.server;
  }

  /** Whether all clients use this transport for good, and the server could send to them now. */
  public isSettled(transport: string | undefined): boolean {
    return [...this.server.sockets.sockets.values()].every(
      ({ conn }) => conn.transport.name === transport && conn.transport.writable,
    );
  }

  @SubscribeMessage('echo')
  public echo(@MessageBody() data: unknown): unknown {
    return data;
  }

  @SubscribeMessage('event')
  public answer(@MessageBody() data: unknown): WsResponse {
    return { event: 'answer', data };
  }

  @UseFilters(TellFilter)
  @SubscribeMessage('fail')
  public fail(): never {
    throw new TypeError('on purpose');
  }

  @SubscribeMessage('join')
  public async join(
    @ConnectedSocket() client: Socket,
    @MessageBody() room: string,
  ): Promise<string> {
    await client.join(room);

    return room;
  }

  @SubscribeMessage('tell')
  public tell(@MessageBody() { room, text }: { room: string; text: string }): void {
    this.server.to(room).emit('told', text);
  }

  @SubscribeMessage('who')
  public who(@ConnectedSocket() { handshake, request }: Socket): unknown {
    return {
      address: handshake.address,
      cookie: handshake.headers.cookie,
      query: handshake.query['room'],
      auth: handshake.auth,
      url: request.url?.split('?')[0],
      agent: request.headers['x-agent'],
    };
  }
}

const nest = (levels: number): unknown => JSON.parse(`${'['.repeat(levels)}${']'.repeat(levels)}`);

@WebSocketGateway({ namespace: 'admin' })
class AdminGateway {
  @SubscribeMessage('echo')
  public echo(@MessageBody() data: unknown): unknown {
    return { admin: data };
  }
}

describe.each([[['polling']], [['websocket']], [['polling', 'websocket']]])(
  'BunIoAdapter over %p',
  (transports) => {
    let sut: TestingSockets;

    beforeEach(async () => {
      events.length = 0;
      sut = await TestingSockets.start({ providers: [ChatGateway, AdminGateway] });
    });

    afterEach(async () => {
      await sut.close();
    });

    it('answers a message with an acknowledgement, text and binary', async () => {
      // Given
      const client = await sut.open('/', { transports });
      const bytes = Buffer.from([0, 1, 255]);

      // When
      const text: unknown = await client.emitWithAck('echo', { a: 'ї', list: [1] });
      const binary: Uint8Array = await client.emitWithAck('echo', bytes);

      // Then
      expect(text).toEqual({ a: 'ї', list: [1] });
      expect(Buffer.from(binary)).toEqual(bytes);
    });

    it('sends events of a handler and of a filter', async () => {
      // Given
      const client = await sut.open('/', { transports });
      const answer = TestingSockets.once(client, 'answer');
      const failure = TestingSockets.once(client, 'failed');

      // When
      client.emit('event', 5);
      client.emit('fail');

      // Then
      expect(await answer).toBe(5);
      expect(await failure).toBe('on purpose');
    });

    it('tells a room, and nobody else', async () => {
      // Given
      const [inside, outside] = await Promise.all([
        sut.open('/', { transports }),
        sut.open('/', { transports }),
      ]);

      const heard: unknown[] = [];

      outside.on('told', (text) => heard.push(text));
      await inside.emitWithAck('join', 'red');

      // When
      const told = TestingSockets.once(inside, 'told');

      outside.emit('tell', { room: 'red', text: 'hi' });

      // Then
      expect(await told).toBe('hi');
      expect(await outside.emitWithAck('echo', 1)).toBe(1);
      expect(heard).toEqual([]);
    });

    it('lets go of a client that nests its data too deep, and serves the others', async () => {
      // Given
      const [client, other] = await Promise.all([
        sut.open('/admin', { transports }),
        sut.open('/', { transports }),
      ]);

      const left = TestingSockets.once(client, 'disconnect');

      expect(await client.emitWithAck('echo', nest(4000))).toEqual({ admin: nest(4000) });

      // When
      client.emit('echo', nest(5000));

      // Then
      await left;
      expect(await other.emitWithAck('echo', 1)).toBe(1);
    });

    it.each(['0', ' '])(
      'finds a deep nesting behind a namespace with a quote, type "%s"',
      async (type) => {
        // Given
        const server = sut.app.get(ChatGateway).namespaces;
        const seen = jest.fn();

        server.of(/^\/room-.+$/).on('connection', seen);

        const { sid }: { sid: string } = JSON.parse(
          (await (await sut.ask('transport=polling')).text()).slice(1),
        );

        // When
        // Each time to another one, as a second join of the same ends the session too
        const send = (levels: number): Promise<Response> =>
          sut.ask(`transport=polling&sid=${sid}`, {
            method: 'POST',
            body: `4${type}/room-${levels}",{"a":${'['.repeat(levels)}${']'.repeat(levels)}}`,
          });

        await send(10);
        await TestingSockets.until(() => seen.mock.calls.length > 0);
        await send(6000);

        // Then: the session is over, once the client has polled what waited for it
        await sut.ask(`transport=polling&sid=${sid}`);
        expect((await sut.ask(`transport=polling&sid=${sid}`)).status).toBe(400);
        expect(seen).toHaveBeenCalledTimes(1);
      },
    );

    it('serves a namespace of another gateway', async () => {
      // Given
      const client = await sut.open('/admin', { transports });

      // Then
      expect(await client.emitWithAck('echo', 1)).toEqual({ admin: 1 });
    });

    it('shows the handshake to gateways, also later', async () => {
      // Given
      const client = await sut.open('/', {
        transports,
        auth: { token: 'good' },
        query: { room: 'a b' },
        extraHeaders: { cookie: 'session=1', 'x-agent': 'test' },
      });

      await Bun.sleep(20);

      // Then
      expect(await client.emitWithAck('who')).toEqual({
        address: '127.0.0.1',
        cookie: 'session=1',
        query: 'a b',
        auth: { token: 'good' },
        url: '/socket.io/',
        agent: 'test',
      });
    });

    it('refuses a client in server.use()', async () => {
      const client = sut.connect('/', { transports, auth: { token: 'bad' } });

      expect(await TestingSockets.once(client, 'connect_error')).toMatchObject({
        message: 'no entry',
      });

      expect(events).toEqual([]);
    });

    it('notices clients that come and go', async () => {
      // Given
      const client = await sut.open('/', { transports });

      // When
      client.disconnect();
      await TestingSockets.until(() => events.includes('disconnect'));

      // Then
      expect(events).toEqual(['connect 127.0.0.1', 'disconnect']);
    });

    it('lets a client connect again', async () => {
      // Given
      const client = await sut.open('/', {
        transports,
        reconnection: true,
        reconnectionDelay: 5,
      });

      const first = client.id;

      // When
      const again = TestingSockets.once(client, 'connect');

      client.io.engine.close();
      await again;

      // Then
      expect(client.id).not.toBe(first);
      expect(await client.emitWithAck('echo', 1)).toBe(1);
    });

    it('sends large messages whole', async () => {
      // Given
      const client = await sut.open('/', { transports });
      const text = 'ї'.repeat(200_000);

      // Then
      expect(await client.emitWithAck('echo', text)).toBe(text);
    });

    it('closes its clients with the application', async () => {
      // Given
      const client = await sut.open('/', { transports });
      const reason = TestingSockets.once(client, 'disconnect');

      // Between two polls, or in the move to WebSocket, nobody could tell it
      await TestingSockets.until(() => sut.app.get(ChatGateway).isSettled(transports.at(-1)));

      // When
      await sut.app.close();

      // Then
      expect(await reason).toBe('transport close');
    });
  },
);

describe('BunIoAdapter', () => {
  it('moves a client from polling to WebSocket', async () => {
    // Given
    const sut = await TestingSockets.start({ providers: [ChatGateway] });
    const client = await sut.open();

    // When: it may have moved before the test could listen
    await TestingSockets.until(() => client.io.engine.transport.name !== 'polling');

    // Then
    expect(await client.emitWithAck('echo', 1)).toBe(1);

    await sut.close();
  });
});
