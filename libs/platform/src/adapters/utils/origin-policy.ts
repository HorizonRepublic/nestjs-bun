import { InvalidOriginError } from '../../errors/invalid-origin.error.ts';
import type { AllowedOrigins, OriginCheck } from '../../types/origin.ts';
import type { BunHttpRequest } from '../bun-http-request.ts';
import { HttpHeader } from './http-header.ts';

/**
 * Whether the page a request comes from may connect to a gateway.
 *
 * Why: browsers send cookies along with a WebSocket from any page, and CORS does not stop it.
 */
export class OriginPolicy {
  private static readonly anyOrigin = '*';
  private static readonly siteHeader = 'sec-fetch-site';
  private static readonly sameOrigin = 'same-origin';
  private static readonly webProtocols: ReadonlySet<string> = new Set(['http:', 'https:']);

  // Those that applications without a browser may make of the address they connect to
  private static readonly ownProtocols: ReadonlySet<string> = new Set([
    ...OriginPolicy.webProtocols,
    'ws:',
    'wss:',
  ]);

  // Of applications in a web view, such as "capacitor://localhost"
  private static readonly appOrigin = /^[a-z][a-z\d+.-]*:\/\/[^/?#\s]*$/;

  private readonly isOpen: boolean;
  private readonly check: OriginCheck | null;
  private readonly listed: readonly (string | RegExp)[];

  /** The second is asked about a client without an origin, and refuses it by an error. */
  public constructor(
    allowed: AllowedOrigins = [],
    private readonly askUnnamed: (() => Promise<unknown>) | null = null,
  ) {
    this.isOpen = allowed === OriginPolicy.anyOrigin;
    this.check = typeof allowed === 'function' ? allowed : null;
    this.listed = this.isOpen || typeof allowed === 'function' ? [] : [allowed].flat();

    for (const origin of this.listed) OriginPolicy.assertOrigin(origin);
  }

  // One with a slash at the end would never match, and nobody would know why
  private static assertOrigin(origin: unknown): void {
    if (origin instanceof RegExp) return;
    if (typeof origin !== 'string') throw new InvalidOriginError(origin);

    const url = URL.parse(origin);

    if (url === null || origin.includes(OriginPolicy.anyOrigin)) {
      throw new InvalidOriginError(origin);
    }

    const isWeb = OriginPolicy.webProtocols.has(url.protocol);
    const isSent = isWeb ? url.origin === origin : OriginPolicy.appOrigin.test(origin);

    if (!isSent) throw new InvalidOriginError(origin);
  }

  public async allows(request: BunHttpRequest): Promise<boolean> {
    if (this.isOpen) return true;

    const origin = request.readHeader(HttpHeader.origin);

    // Only browsers send it, and only their users can be tricked into connecting
    if (origin === undefined) {
      // A browser that asks for its own host by GET does not tell the page, but says this
      const isOwnPage = request.readHeader(OriginPolicy.siteHeader) === OriginPolicy.sameOrigin;

      if (!isOwnPage) await this.askUnnamed?.();

      return true;
    }

    if (OriginPolicy.isOwn(origin, request.hostname)) return true;

    if (this.check !== null) {
      // JavaScript code may give anything, such as the user it has found
      const answer: unknown = await this.check(origin, request);

      return answer === true;
    }

    // Not test(): with the "g" flag it would remember the last request
    return this.listed.some((one) =>
      one instanceof RegExp ? origin.search(one) !== -1 : one === origin,
    );
  }

  // Not the port, which cookies ignore too, nor the protocol, which a proxy may hide
  private static isOwn(origin: string, hostname: string | undefined): boolean {
    const page = URL.parse(origin);

    if (page === null || hostname === undefined || !OriginPolicy.ownProtocols.has(page.protocol)) {
      return false;
    }

    // Parsed too: clients may write it in capitals
    return URL.parse(`${page.protocol}//${hostname}`)?.hostname === page.hostname;
  }
}
