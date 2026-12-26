import { once } from 'node:events';
import { connect } from 'node:net';
import type { Socket } from 'node:net';

/** A WebSocket client that remembers what it got. */
export class TestingClient {
  private readonly received: unknown[] = [];
  private readonly waiting: (() => void)[] = [];

  /** Settles with the code and the reason once the connection ends. */
  public readonly closed: Promise<{ code: number; reason: string }>;

  private constructor(public readonly socket: WebSocket) {
    socket.addEventListener('message', ({ data }) => {
      this.received.push(data);
      for (const wake of this.waiting.splice(0)) wake();
    });

    this.closed = new Promise((resolve) => {
      socket.addEventListener('close', ({ code, reason }) => {
        resolve({ code, reason });
      });
    });
  }

  /** Rejects when the server refuses. */
  public static async open(
    url: string,
    options: { headers?: Record<string, string>; protocols?: string[] } = {},
  ): Promise<TestingClient> {
    const client = new TestingClient(new WebSocket(url, options));

    await new Promise<void>((resolve, reject) => {
      client.socket.addEventListener('open', () => {
        resolve();
      });

      client.socket.addEventListener('close', () => {
        reject(new TypeError('refused'));
      });
    });

    return client;
  }

  /** A connected client that never reads. */
  public static async openStalled(port: number, path = '/'): Promise<Socket> {
    const socket = connect(port, '127.0.0.1');

    socket.on('error', () => undefined);

    socket.write(
      `GET ${path} HTTP/1.1\r\nHost: h.test\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n',
    );

    await once(socket, 'readable');

    return socket;
  }

  /** A short text message, as a client that writes to the socket itself has to send it. */
  public static frame(text: string): Buffer {
    return TestingClient.mask(0x81, Buffer.from(text));
  }

  /** The answer to a ping. */
  public static framePong(payload: Buffer): Buffer {
    return TestingClient.mask(0x8a, payload);
  }

  private static mask(kind: number, payload: Buffer): Buffer {
    const masked = 0x80;

    // A mask of zeros leaves the bytes as they are
    return Buffer.concat([Buffer.from([kind, masked + payload.length, 0, 0, 0, 0]), payload]);
  }

  public send(event: string, data?: unknown): void {
    this.socket.send(JSON.stringify({ event, data }));
  }

  /** The first messages, once there are so many. */
  public async take(count: number): Promise<unknown[]> {
    while (this.received.length < count) {
      // oxlint-disable-next-line no-await-in-loop -- one message after the other
      await new Promise<void>((resolve) => {
        this.waiting.push(resolve);
      });
    }

    return this.received
      .splice(0, count)
      .map((message) => (typeof message === 'string' ? JSON.parse(message) : message));
  }

  /** Waits, but not past the end of the connection. */
  public async closedOr(milliseconds: number): Promise<void> {
    await Promise.race([this.closed, Bun.sleep(milliseconds)]);
  }

  public get count(): number {
    return this.received.length;
  }
}
