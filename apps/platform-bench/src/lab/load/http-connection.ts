import type { Socket } from 'bun';

import type { AnswerListener } from '../types/answer.ts';
import { HttpResponseReader } from './http-response-reader.ts';

/** One connection to a server that sends the same request again and again. */
export class HttpConnection {
  private socket: Socket | undefined;
  private unsent: Uint8Array = new Uint8Array();
  private readonly reader: HttpResponseReader;
  private received = 0;
  private isClosed = false;

  public constructor(
    private readonly request: Uint8Array,
    listener: AnswerListener,
    private readonly fail: (reason: string) => void,
  ) {
    this.reader = new HttpResponseReader(listener);
  }

  /** All bytes since the connection was opened. */
  public get receivedBytes(): number {
    return this.received;
  }

  public async open(hostname: string, port: number): Promise<void> {
    const opened = await Bun.connect({
      hostname,
      port,
      socket: {
        open: (socket) => {
          socket.setNoDelay(true);
        },
        data: (_socket, bytes) => {
          this.read(bytes);
        },
        drain: () => {
          this.flush();
        },
        close: () => {
          this.end('the server closed the connection');
        },
        error: (_socket, error) => {
          this.end(error.message);
        },
      },
    });

    // Given up while it was still being opened
    if (this.isClosed) {
      opened.terminate();
    } else {
      this.socket = opened;
    }
  }

  public send(): void {
    this.unsent =
      this.unsent.length === 0 ? this.request : Buffer.concat([this.unsent, this.request]);

    this.flush();
  }

  /** Closes it without a word to the listener. */
  public close(): void {
    const { socket } = this;

    this.isClosed = true;
    this.socket = undefined;
    socket?.terminate();
  }

  private read(bytes: Buffer): void {
    this.received += bytes.length;

    try {
      this.reader.push(bytes);
    } catch (error) {
      this.end(String(error));
    }
  }

  private flush(): void {
    if (this.unsent.length === 0 || this.socket === undefined) return;

    this.unsent = this.unsent.subarray(this.socket.write(this.unsent));
  }

  private end(reason: string): void {
    if (this.socket === undefined) return;

    this.close();
    this.fail(reason);
  }
}
