import type { LabRequest } from '../types/scenario.ts';

/** Turns a request of a scenario into the bytes that go over the wire. */
export abstract class HttpRequestWriter {
  /** The headers it is sent with, the length included. */
  public static buildHeaders({ headers, body }: LabRequest): Record<string, string> {
    return body === undefined
      ? { ...headers }
      : { ...headers, 'content-length': String(Buffer.byteLength(body)) };
  }

  public static write(request: LabRequest, host: string, port: number): Uint8Array {
    const { method, path, body = '' } = request;

    const lines = Object.entries(HttpRequestWriter.buildHeaders(request)).map(
      ([name, value]) => `${name}: ${value}\r\n`,
    );

    const head = `${method} ${path} HTTP/1.1\r\nhost: ${host}:${port}\r\n${lines.join('')}\r\n`;

    return Buffer.concat([Buffer.from(head), Buffer.from(body)]);
  }
}
