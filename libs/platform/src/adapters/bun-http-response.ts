import { HttpStatus } from '@nestjs/common';

import type { HeaderValue } from '../types/response.ts';
import { HttpHeader } from './utils/http-header.ts';
import { MediaType } from './utils/media-type.ts';
import { RedirectUrl } from './utils/redirect-url.ts';

/**
 * Collects the status and headers Nest sets, then builds the one `Response` for the request.
 * `statusCode` is public because Nest and middleware assign it directly.
 */
export class BunHttpResponse {
  // RFC 9110: these carry no body
  private static readonly bodilessStatuses: ReadonlySet<number> = new Set([
    HttpStatus.NO_CONTENT,
    HttpStatus.RESET_CONTENT,
    HttpStatus.NOT_MODIFIED,
  ]);

  public statusCode: number = HttpStatus.OK;
  private headers: Headers | null = null;
  private result: Response | null = null;
  private resolveResult: ((response: Response) => void) | null = null;

  public constructor(private readonly onSent?: () => void) {}

  public get headersSent(): boolean {
    return this.result !== null;
  }

  /** An array gives one header line per item, which Set-Cookie depends on. */
  public setHeader(name: string, value: HeaderValue): void {
    this.headers ??= new Headers();

    if (Array.isArray(value)) {
      this.headers.delete(name);
      this.appendHeader(name, value);
    } else {
      this.headers.set(name, String(value));
    }
  }

  public appendHeader(name: string, value: HeaderValue): void {
    this.headers ??= new Headers();

    for (const line of [value].flat()) this.headers.append(name, line);
  }

  public getHeader(name: string): string | null {
    return this.headers?.get(name) ?? null;
  }

  public removeHeader(name: string): void {
    this.headers?.delete(name);
  }

  /** A bare 500 for failures outside Nest's exception layer; no error detail leaves the server. */
  public sendServerError(): void {
    this.statusCode = HttpStatus.INTERNAL_SERVER_ERROR;
    this.sendEmpty();
  }

  public sendEmpty(): void {
    if (this.forbidsBody()) this.removeHeader(HttpHeader.contentType);

    this.finish(new Response(null, this.buildInit()));
  }

  /** Plain text unless a content type was set, as `NodeAdapter` replies. */
  public sendText(text: string): void {
    this.sendBody(text, MediaType.plainText);
  }

  public sendJson(value: unknown): void {
    if (this.getHeader(HttpHeader.contentType) === null && !this.forbidsBody()) {
      this.finish(Response.json(value, this.buildInit()));

      return;
    }

    this.sendBody(JSON.stringify(value), MediaType.json);
  }

  public sendBytes(bytes: NodeJS.ArrayBufferView | ArrayBuffer): void {
    this.sendBody(bytes, MediaType.octetStream);
  }

  public redirect(statusCode: number, url: string): void {
    this.statusCode = statusCode;
    this.setHeader(HttpHeader.location, RedirectUrl.encode(url));
    this.sendEmpty();
  }

  /** The response, once a handler sends it. */
  public takeResult(): Promise<Response> {
    return new Promise((resolve) => {
      this.resolveResult = resolve;

      if (this.result !== null) resolve(this.result);
    });
  }

  private sendBody(body: string | NodeJS.ArrayBufferView | ArrayBuffer, defaultType: string): void {
    if (this.forbidsBody()) {
      this.sendEmpty();

      return;
    }

    const contentType = this.getHeader(HttpHeader.contentType);

    if (contentType === null) {
      this.setHeader(HttpHeader.contentType, defaultType);
    } else if (typeof body === 'string') {
      this.setHeader(HttpHeader.contentType, MediaType.addCharset(contentType));
    }

    this.finish(new Response(body, this.buildInit()));
  }

  private forbidsBody(): boolean {
    return BunHttpResponse.bodilessStatuses.has(this.statusCode);
  }

  private buildInit(): ResponseInit {
    const headers = this.headers;

    return headers === null ? { status: this.statusCode } : { status: this.statusCode, headers };
  }

  // Only the first response counts, as headers cannot be sent twice on Node
  private finish(response: Response): void {
    if (this.result !== null) return;

    this.result = response;
    this.onSent?.();
    this.resolveResult?.(response);
  }
}
