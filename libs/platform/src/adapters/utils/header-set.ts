import { HttpHeader } from './http-header.ts';
import { MediaType } from './media-type.ts';

/** Headers that many answers have in common. Nothing may change them once they are made. */
export class HeaderSet {
  private static readonly maxNames = 16;
  private static readonly maxValues = 4;
  private static readonly maxSets = 1024;
  private static readonly maxStatuses = 8;

  // Only what comes again and again is kept: a value may belong to one client
  private static readonly neededSights = 64;
  private static readonly places = 4096;
  private static readonly seen = new Uint32Array(HeaderSet.places);
  private static readonly sights = new Uint8Array(HeaderSet.places);
  private static count = 0;

  // Other headers may carry a secret of one client, unless a decorator fixes the value
  private static readonly maxLength = 1024;
  private static readonly fixed = new Set<string>();
  private static readonly names: ReadonlySet<string> = new Set([
    'accept-ranges',
    'access-control-allow-credentials',
    'access-control-allow-headers',
    'access-control-allow-methods',
    'access-control-allow-origin',
    'access-control-expose-headers',
    'access-control-max-age',
    'allow',
    'cache-control',
    'content-language',
    'content-security-policy',
    'content-security-policy-report-only',
    'content-type',
    'cross-origin-embedder-policy',
    'cross-origin-opener-policy',
    'cross-origin-resource-policy',
    'expires',
    'origin-agent-cluster',
    'permissions-policy',
    'pragma',
    'referrer-policy',
    'server',
    'strict-transport-security',
    'timing-allow-origin',
    'vary',
    'x-content-type-options',
    'x-dns-prefetch-control',
    'x-download-options',
    'x-frame-options',
    'x-permitted-cross-domain-policies',
    'x-powered-by',
    'x-robots-tag',
    'x-xss-protection',
  ]);

  private static readonly none = new HeaderSet(new Headers());

  private readonly following = new Map<string, Map<string, HeaderSet>>();
  private readonly plain = new Map<number, Response>();
  private readonly json = new Map<number, Response>();
  private readonly text = new Map<number, Response>();

  /** Whether the application has chosen the type of the body. */
  public readonly hasType: boolean;

  private constructor(private readonly headers: Headers) {
    this.hasType = headers.has(HttpHeader.contentType);
  }

  /** The one every answer starts with. */
  public static get empty(): HeaderSet {
    return HeaderSet.none;
  }

  public get isEmpty(): boolean {
    return this === HeaderSet.none;
  }

  /** To read only. */
  public get shared(): Headers {
    return this.headers;
  }

  /** For one answer alone. */
  public copy(): Headers {
    return new Headers(this.headers);
  }

  /** With one more header that was checked before, if others have it too. */
  public find(name: string, line: string): HeaderSet | undefined {
    return this.following.get(name)?.get(line);
  }

  /** Keeps it for others once it is common; null as long as it is not. */
  public add(name: string, line: string): HeaderSet | null {
    if (!HeaderSet.isPublic(name, line) || !HeaderSet.isCommon(name, line)) return null;

    const values = this.following.get(name) ?? new Map<string, HeaderSet>();

    const isFull =
      values.size >= HeaderSet.maxValues ||
      (values.size === 0 && this.following.size >= HeaderSet.maxNames) ||
      HeaderSet.count >= HeaderSet.maxSets;

    if (isFull) return null;

    const headers = this.copy();

    headers.set(name, line);

    const next = new HeaderSet(headers);

    HeaderSet.count++;
    values.set(line, next);
    this.following.set(name, values);

    return next;
  }

  /** For a value that is written in the code of the application. */
  public static fix(name: string, line: string): void {
    HeaderSet.fixed.add(`${name}:${line}`);
  }

  private static isPublic(name: string, line: string): boolean {
    // oxlint-disable-next-line typescript/no-unnecessary-type-conversion -- Node takes a number too
    const lowerName = String(name).toLowerCase();

    if (lowerName === HttpHeader.setCookie || line.length > HeaderSet.maxLength) return false;

    return HeaderSet.names.has(lowerName) || HeaderSet.fixed.has(`${name}:${line}`);
  }

  // Each place counts one header at a time, and forgets it when others come more often
  private static isCommon(name: string, line: string): boolean {
    const { neededSights, places, seen, sights } = HeaderSet;
    const mark = Bun.hash.xxHash32(`${name}:${line}`);
    const place = mark % places;
    const count = sights[place] ?? 0;

    if (seen[place] !== mark) {
      if (count === 0) seen[place] = mark;

      sights[place] = Math.max(count - 1, count === 0 ? 1 : 0);

      return false;
    }

    if (count + 1 >= neededSights) return true;

    sights[place] = count + 1;

    return false;
  }

  /** Status and headers for a body without a type of its own. */
  public getHead(status: number): Response {
    return HeaderSet.pick(this.plain, status, this.headers, null);
  }

  public getJsonHead(status: number): Response {
    return HeaderSet.pick(this.json, status, this.headers, MediaType.jsonUtf8);
  }

  public getTextHead(status: number): Response {
    return HeaderSet.pick(this.text, status, this.headers, MediaType.plainText);
  }

  private static pick(
    heads: Map<number, Response>,
    status: number,
    shared: Headers,
    type: string | null,
  ): Response {
    const known = heads.get(status);

    if (known !== undefined) return known;

    const headers = new Headers(shared);

    if (type !== null) headers.set(HttpHeader.contentType, type);

    const head = new Response(null, { status, headers });

    if (heads.size < HeaderSet.maxStatuses) heads.set(status, head);

    return head;
  }
}
