import type { CheckedAnswer } from '../types/answer.ts';
import type { LabExpectation, LabRequest } from '../types/scenario.ts';
import { HttpConnection } from './http-connection.ts';
import { HttpRequestWriter } from './http-request-writer.ts';

/** Asks a server once and holds its answer against what a scenario expects. */
export abstract class AnswerCheck {
  private static readonly timeoutMs = 10_000;
  private static readonly contentType = 'content-type';
  private static readonly shownLength = 120;

  public static async ask(
    request: LabRequest,
    host: string,
    port: number,
    timeoutMs: number = AnswerCheck.timeoutMs,
  ): Promise<CheckedAnswer> {
    const { promise, resolve, reject } = Promise.withResolvers<CheckedAnswer>();
    const timer = setTimeout(reject, timeoutMs, new Error('no answer in time'));

    const connection: HttpConnection = new HttpConnection(
      HttpRequestWriter.write(request, host, port),
      (status, body, head) => {
        resolve({ status, head, body: Buffer.from(body), wireBytes: connection.receivedBytes });
      },
      (reason) => {
        reject(new Error(reason));
      },
    );

    try {
      // A firewall may drop the packets, and the system tries for minutes
      await Promise.race([connection.open(host, port), promise]);
      connection.send();

      return await promise;
    } finally {
      clearTimeout(timer);
      connection.close();
    }
  }

  /** What is wrong with an answer; nothing when all is right. */
  public static compare(answer: CheckedAnswer, expected: LabExpectation): string[] {
    const headers = AnswerCheck.parseHeaders(answer.head);

    const body =
      headers.get('content-encoding') === 'gzip' ? AnswerCheck.unzip(answer.body) : answer.body;

    const wrongHeaders = Object.entries(expected.headers)
      .filter(([name, value]) => AnswerCheck.readHeader(headers, name) !== value)
      .map(([name, value]) => `${name} is "${headers.get(name) ?? 'missing'}", not "${value}"`);

    return [
      ...(answer.status === expected.status
        ? []
        : [`the status is ${answer.status}, not ${expected.status}`]),
      ...wrongHeaders,
      ...(Buffer.from(expected.body).equals(body)
        ? []
        : [`the body of ${body.length} bytes is wrong and starts with ${AnswerCheck.show(body)}`]),
    ];
  }

  private static parseHeaders(head: string): Map<string, string> {
    const [, ...lines] = head.split('\r\n');

    return new Map(
      lines.map((line) => {
        const colon = line.indexOf(':');

        return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()] as const;
      }),
    );
  }

  /** Frameworks write the charset in different ways, or leave it out. */
  private static readHeader(headers: Map<string, string>, name: string): string | undefined {
    const value = headers.get(name);

    return name === AnswerCheck.contentType ? value?.split(';')[0]?.trim() : value;
  }

  private static unzip(body: Uint8Array): Uint8Array {
    return Bun.gunzipSync(Uint8Array.from(body));
  }

  private static show(body: Uint8Array): string {
    return JSON.stringify(Buffer.from(body).toString('latin1', 0, AnswerCheck.shownLength));
  }
}
