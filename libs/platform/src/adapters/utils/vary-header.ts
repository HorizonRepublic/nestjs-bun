import type { BunHttpResponse } from '../bun-http-response.ts';
import { HttpHeader } from './http-header.ts';

/** The Vary header: what else an answer depends on, so that no cache serves it to everyone. */
export abstract class VaryHeader {
  private static readonly everything = '*';
  private static readonly listSeparator = ',';

  /** Adds a header name, unless it is there. */
  public static add(response: BunHttpResponse, name: string): void {
    const present = response.getHeader(HttpHeader.vary);

    if (present === undefined || !VaryHeader.covers(String(present), name)) {
      response.appendHeader(HttpHeader.vary, name);
    }
  }

  private static covers(present: string, name: string): boolean {
    const names = present.toLowerCase().split(VaryHeader.listSeparator);
    const known = new Set(names.map((item) => item.trim()));

    return known.has(VaryHeader.everything) || known.has(name.toLowerCase());
  }
}
