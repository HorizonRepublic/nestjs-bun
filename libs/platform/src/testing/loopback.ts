import type { BunHttpServer } from '../adapters/bun-http-server.ts';

/** Test servers on the loopback interface. */
export abstract class Loopback {
  public static readonly host = '127.0.0.1';

  /** Listens on `port`, a free one by default; rejects on the server's "error" event. */
  public static listen(server: BunHttpServer, port = 0): Promise<void> {
    return new Promise((resolve, reject) => {
      server.once('error', reject);

      server.listen(port, Loopback.host, () => {
        resolve();
      });
    });
  }

  public static close(server: BunHttpServer): Promise<void> {
    return new Promise((resolve) => {
      server.close(() => {
        resolve();
      });
    });
  }

  /** The origin a listening server answers on. */
  public static buildOrigin(server: BunHttpServer): string {
    return `http://${Loopback.host}:${Loopback.readPort(server)}`;
  }

  /** 0 for a server that does not listen on a port. */
  public static readPort(server: BunHttpServer): number {
    const address = server.address();

    return typeof address === 'object' ? (address?.port ?? 0) : 0;
  }
}
