/** A client of the specs: what arrives is kept, so no answer is missed. */
export class WsClient implements AsyncDisposable {
  private readonly messages: string[] = [];
  private wake: (() => void) | null = null;

  private readonly closed = Promise.withResolvers<CloseEvent>();

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener('message', ({ data }) => {
      this.messages.push(String(data));
      this.wake?.();
    });

    socket.addEventListener('close', (event) => {
      this.closed.resolve(event);
      this.wake?.();
    });
  }

  static async connect(
    url: string,
    options: Bun.WebSocketOptions = {},
  ): Promise<WsClient> {
    const socket = new WebSocket(url.replace('http', 'ws'), options);
    const client = new WsClient(socket);

    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve);
      socket.addEventListener('close', reject);
    });

    return client;
  }

  get protocol(): string {
    return this.socket.protocol;
  }

  sendText(text: string): void {
    this.socket.send(text);
  }

  send(event: string, data?: unknown): void {
    this.sendText(JSON.stringify({ event, data }));
  }

  async next(): Promise<unknown> {
    while (this.messages.length === 0) {
      if (this.socket.readyState === WebSocket.CLOSED) {
        throw new TypeError('The client has left');
      }

      // oxlint-disable-next-line no-await-in-loop -- until there is one
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }

    return JSON.parse(this.messages.shift() ?? '');
  }

  /** The answer to a message; whatever came before it would be the answer too. */
  async ask(event: string, data?: unknown): Promise<unknown> {
    this.send(event, data);

    return this.next();
  }

  /** Reads nothing more, as a client on a slow network. */
  pause(): void {
    this.socket.pause();
  }

  resume(): void {
    this.socket.resume();
  }

  async waitForMessages(count: number): Promise<void> {
    while (this.messages.length < count) {
      // oxlint-disable-next-line no-await-in-loop -- until there are enough
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }

  async waitForClose(): Promise<number> {
    return (await this.closed.promise).code;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    this.socket.close();
    await this.closed.promise;
  }
}

/** The status of a handshake, which a WebSocket does not tell. */
export const shakeHands = async (
  url: string,
  headers: Record<string, string> = {},
): Promise<Response> =>
  fetch(url, {
    headers: {
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
      ...headers,
    },
  });
