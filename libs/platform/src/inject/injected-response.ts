import { Readable } from 'node:stream';

import { HttpHeader } from '../adapters/utils/http-header.ts';
import { HttpMethod } from '../adapters/utils/http-method.ts';
import { Reply } from '../adapters/utils/reply.ts';
import { InjectFailedError } from '../errors/inject-failed.error.ts';
import type { InjectedCookie, InjectResponse } from '../types/inject.ts';
import type { BunHttpHeaders } from '../types/request.ts';

/** The whole answer to `inject()`, with the names that Fastify's and NodeAdapter's have. */
export class InjectedResponse implements InjectResponse {
  public readonly statusCode: number;
  public readonly statusMessage: string;

  // Fields and closures, not getters and methods: tests take them out of the answer, or copy it
  public readonly body: string;
  public readonly payload: string;
  public readonly cookies: InjectedCookie[];
  public readonly json: InjectResponse['json'];
  public readonly stream: InjectResponse['stream'];

  private constructor(
    { status }: Response,
    public readonly headers: BunHttpHeaders,
    public readonly rawPayload: Buffer,
  ) {
    this.statusCode = status;
    this.statusMessage = Reply.nameStatus(status);
    this.body = rawPayload.toString();
    this.payload = this.body;

    this.cookies = (headers[HttpHeader.setCookie] ?? []).map((line) =>
      InjectedResponse.parseCookie(line),
    );

    // oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- as light-my-request types it
    this.json = <Body>(): Body => JSON.parse(this.body);
    this.stream = (): Readable => Readable.from([rawPayload]);
  }

  /** Reads the body to its end; rejects when it fails on the way. */
  public static async read(response: Response, method: string): Promise<InjectedResponse> {
    const headers = response.headers.toJSON();
    const bytes = await InjectedResponse.readBody(response);

    // Bun.serve adds it for HEAD too; one sent in parts would go without it
    const isMeasured = response.body !== null && !response.headers.has(HttpHeader.transferEncoding);

    if (isMeasured) headers[HttpHeader.contentLength] ??= String(bytes.length);

    return new InjectedResponse(
      response,
      headers,
      method === HttpMethod.head ? Buffer.alloc(0) : bytes,
    );
  }

  private static async readBody(response: Response): Promise<Buffer> {
    try {
      const parts: Uint8Array[] = [];

      // Each copied at once: its writer may fill the same buffer again
      for await (const part of response.body ?? []) parts.push(Buffer.from(part));

      return Buffer.concat(parts);
    } catch (error) {
      throw new InjectFailedError(error);
    }
  }

  // Not Bun.Cookie, which adds attributes that were not sent
  private static parseCookie(line: string): InjectedCookie {
    const [pair = '', ...attributes] = line.split(';');
    const [name, value] = InjectedResponse.splitPair(pair);
    const cookie: InjectedCookie = { name, value: InjectedResponse.decode(value) };

    for (const attribute of attributes) {
      const [key, text] = InjectedResponse.splitPair(attribute);

      InjectedResponse.cookieAttributes.get(key.toLowerCase())?.(cookie, text);
    }

    return cookie;
  }

  private static splitPair(pair: string): [name: string, value: string] {
    const [name = '', ...value] = pair.split('=');

    return [name.trim(), value.join('=').trim()];
  }

  // A Map, as the server may send any name, "__proto__" too
  private static readonly cookieAttributes: ReadonlyMap<
    string,
    (cookie: InjectedCookie, text: string) => void
  > = new Map<string, (cookie: InjectedCookie, text: string) => void>([
    ['path', (cookie, text): void => void (cookie.path = text)],
    ['domain', (cookie, text): void => void (cookie.domain = text)],
    ['expires', (cookie, text): void => void (cookie.expires = new Date(text))],
    ['max-age', (cookie, text): void => void (cookie.maxAge = Number(text))],
    ['samesite', (cookie, text): void => void (cookie.sameSite = text)],
    ['priority', (cookie, text): void => void (cookie.priority = text)],
    ['secure', (cookie): void => void (cookie.secure = true)],
    ['httponly', (cookie): void => void (cookie.httpOnly = true)],
    ['partitioned', (cookie): void => void (cookie.partitioned = true)],
  ]);

  private static decode(value: string): string {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
}
