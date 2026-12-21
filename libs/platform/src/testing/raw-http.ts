import { Loopback } from './loopback.ts';

/** Requests written to a socket as given: fetch() resolves dot segments and always sends a Host. */
export abstract class RawHttp {
  private static readonly lineEnd = '\r\n';
  private static readonly closeHeader = 'Connection: close';

  /** The whole response to a request head (request line and headers) sent to the loopback port. */
  public static send(port: number, head: string): Promise<string> {
    return new Promise((resolve, reject) => {
      let received = '';

      Bun.connect({
        hostname: Loopback.host,
        port,
        socket: {
          open: (socket) => {
            socket.write(
              `${head}${RawHttp.lineEnd}${RawHttp.closeHeader}${RawHttp.lineEnd}${RawHttp.lineEnd}`,
            );
          },
          data: (_socket, chunk) => {
            received += chunk.toString('latin1');
          },
          close: () => {
            resolve(received);
          },
          error: (_socket, error) => {
            reject(error);
          },
        },
      }).catch(reject);
    });
  }

  /** The status code of a response send() returned. */
  public static readStatus(response: string): number {
    return Number(response.split(' ')[1]);
  }

  /** The body of a response send() returned, after the blank line. */
  public static readBody(response: string): string {
    const separator = `${RawHttp.lineEnd}${RawHttp.lineEnd}`;

    return response.slice(response.indexOf(separator) + separator.length);
  }
}
