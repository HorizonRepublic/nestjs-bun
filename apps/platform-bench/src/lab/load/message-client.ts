import type { ClientProtocol } from '../types/scenario.ts';

type MessageListener = (message: string) => void;

/**
 * A client of a gateway, on the `WebSocket` of Bun.
 *
 * Why: the few messages of Socket.IO are written by hand, as its own client would cost more
 * than the servers. Each message is compared as text, so nothing has to be parsed.
 */
export class MessageClient {
  private static readonly socketPath = '/socket.io/?EIO=4&transport=websocket';

  // Packets of Engine.IO 4 with those of Socket.IO 5 inside
  private static readonly handshake = '0{';
  private static readonly ping = '2';
  private static readonly pong = '3';
  private static readonly connect = '40';
  private static readonly eventPrefix = '42';

  private readonly opened = Promise.withResolvers<void>();
  private readonly socket: WebSocket;
  private isClosing = false;

  /** Why the connection ended too early, or null while it is open. */
  public lossReason: string | null = null;

  /** Gets every message with an event. */
  public listener: MessageListener = () => undefined;

  /** Gets the reason when the connection ends too early. */
  public onLoss: (reason: string) => void = () => undefined;

  public constructor(
    host: string,
    port: number,
    private readonly protocol: Exclude<ClientProtocol, 'events'>,
  ) {
    const path = protocol === 'socket.io' ? MessageClient.socketPath : '/';

    this.socket = new WebSocket(`ws://${host}:${port}${path}`);

    this.socket.addEventListener('open', () => {
      if (protocol === 'websocket') this.opened.resolve();
    });

    this.socket.addEventListener('message', ({ data }) => {
      this.read(String(data));
    });

    this.socket.addEventListener('close', ({ code }) => {
      this.lose(`the server closed a socket with the code ${code}`);
    });
  }

  public async waitUntilOpen(): Promise<void> {
    return this.opened.promise;
  }

  /** What has to come back for an event with `data`, and also what is sent. */
  public format(event: string, data: object): string {
    return this.protocol === 'socket.io'
      ? `${MessageClient.eventPrefix}${JSON.stringify([event, data])}`
      : JSON.stringify({ event, data });
  }

  public send(message: string): void {
    this.socket.send(message);
  }

  public close(): void {
    this.isClosing = true;
    this.socket.close();
  }

  private read(message: string): void {
    if (this.protocol === 'websocket' || message.startsWith(MessageClient.eventPrefix)) {
      this.listener(message);
    } else if (message.startsWith(MessageClient.handshake)) {
      this.socket.send(MessageClient.connect);
    } else if (message.startsWith(MessageClient.connect)) {
      this.opened.resolve();
    } else if (message === MessageClient.ping) {
      this.socket.send(MessageClient.pong);
    }
  }

  private lose(reason: string): void {
    if (this.isClosing) return;

    this.lossReason = reason;
    this.opened.reject(new Error(reason));
    this.onLoss(reason);
  }
}
