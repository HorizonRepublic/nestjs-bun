import { HttpStatus } from '@nestjs/common';

import { HttpHeader } from './utils/http-header.ts';
import { MediaType } from './utils/media-type.ts';

/**
 * Collects the status and headers Nest sets, then builds the one `Response` for the request.
 * `statusCode` is public because Nest and middleware assign it directly.
 */
export class BunHttpResponse {
  public statusCode: number = HttpStatus.OK;
  private headers: Headers | null = null;
  private result: Response | null = null;
  private resolveResult: ((response: Response) => void) | null = null;

  public get headersSent(): boolean {
    return this.result !== null;
  }

  public setHeader(name: string, value: string): void {
    this.headers ??= new Headers();
    this.headers.set(name, value);
  }

  public appendHeader(name: string, value: string): void {
    this.headers ??= new Headers();
    this.headers.append(name, value);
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
    this.finish(new Response(null, this.buildInit()));
  }

  /** Plain text unless a content type was set, as `NodeAdapter` replies. */
  public sendText(text: string): void {
    this.setDefaultContentType(MediaType.plainText);
    this.finish(new Response(text, this.buildInit()));
  }

  public sendJson(value: unknown): void {
    if (this.getHeader(HttpHeader.contentType) === null) {
      this.finish(Response.json(value, this.buildInit()));

      return;
    }

    this.finish(new Response(JSON.stringify(value), this.buildInit()));
  }

  public sendBytes(bytes: Uint8Array | ArrayBuffer | DataView): void {
    this.setDefaultContentType(MediaType.octetStream);
    this.finish(new Response(bytes, this.buildInit()));
  }

  public redirect(statusCode: number, url: string): void {
    this.statusCode = statusCode;
    this.setHeader(HttpHeader.location, url);
    this.finish(new Response(null, this.buildInit()));
  }

  /** The response, at once when it is sent, otherwise once a handler sends it. */
  public takeResult(): Response | Promise<Response> {
    if (this.result !== null) return this.result;

    return new Promise((resolve) => {
      this.resolveResult = resolve;
    });
  }

  private setDefaultContentType(contentType: string): void {
    if (this.getHeader(HttpHeader.contentType) === null) {
      this.setHeader(HttpHeader.contentType, contentType);
    }
  }

  private buildInit(): ResponseInit {
    const headers = this.headers;

    return headers === null ? { status: this.statusCode } : { status: this.statusCode, headers };
  }

  // Only the first response counts, as headers cannot be sent twice on Node
  private finish(response: Response): void {
    if (this.result !== null) return;

    this.result = response;
    this.resolveResult?.(response);
  }
}
