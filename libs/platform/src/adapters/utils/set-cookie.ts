import { InvalidCookieError } from '../../errors/invalid-cookie.error.ts';
import type { BunCookieOptions } from '../../types/cookie.ts';

/**
 * Writes the value of a Set-Cookie header.
 *
 * Why not Bun.Cookie: it adds SameSite=Lax to every cookie and silently leaves the priority out.
 */
export abstract class SetCookie {
  private static readonly secondMs = 1000;
  private static readonly algorithm = 'sha256';
  private static readonly padding = /[=]+$/;
  private static readonly name = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
  private static readonly value = /^("?)[\w!#$%&'()*+\-./:<=>?@[\]^`{|}~]*\1$/;
  private static readonly path = /^[\w !"#$%&'()*+,\-./:=>?@[\\\]^`{|}~]*$/;
  private static readonly domain =
    /^\.?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

  private static readonly priorities: ReadonlyMap<unknown, string> = new Map([
    ['low', 'Low'],
    ['medium', 'Medium'],
    ['high', 'High'],
  ]);

  private static readonly sites: ReadonlyMap<unknown, string> = new Map<unknown, string>([
    [true, 'Strict'],
    ['strict', 'Strict'],
    ['lax', 'Lax'],
    ['none', 'None'],
  ]);

  public static serialize(name: string, value: string, options: BunCookieOptions): string {
    const checkedName = SetCookie.check('name', SetCookie.name, name);

    const checkedValue = SetCookie.check(
      'value',
      SetCookie.value,
      options.encode?.(value) ?? encodeURIComponent(value),
    );

    return [
      `${checkedName}=${checkedValue}`,
      ...SetCookie.listLifetime(options),
      ...SetCookie.listScope(options),
      ...SetCookie.listRules(options),
    ].join('; ');
  }

  private static *listLifetime({ maxAge, expires }: BunCookieOptions): Generator<string> {
    if (maxAge !== undefined && maxAge !== null) {
      const milliseconds = SetCookie.readNumber(maxAge);

      if (!Number.isFinite(milliseconds)) throw new InvalidCookieError('maxAge');

      yield `Max-Age=${Math.floor(milliseconds / SetCookie.secondMs)}`;
      yield `Expires=${SetCookie.formatDate(new Date(Date.now() + milliseconds))}`;
    } else if (expires) {
      yield `Expires=${SetCookie.formatDate(expires)}`;
    }
  }

  // Configuration often gives it as text
  private static readNumber(value: unknown): number {
    return Number(value);
  }

  private static *listScope({ domain, path }: BunCookieOptions): Generator<string> {
    if (domain) yield `Domain=${SetCookie.check('domain', SetCookie.domain, domain)}`;
    if (path !== '') yield `Path=${SetCookie.check('path', SetCookie.path, path ?? '/')}`;
  }

  private static *listRules(options: BunCookieOptions): Generator<string> {
    const { httpOnly, secure, partitioned, priority, sameSite } = options;

    if (httpOnly) yield 'HttpOnly';
    if (secure) yield 'Secure';
    if (partitioned) yield 'Partitioned';
    if (priority) yield `Priority=${SetCookie.pick('priority', SetCookie.priorities, priority)}`;
    if (sameSite) yield `SameSite=${SetCookie.pick('sameSite', SetCookie.sites, sameSite)}`;
  }

  /** As cookie-parser expects it: the value, a dot and its HMAC. */
  public static sign(value: string, secret: string): string {
    const signature = new Bun.CryptoHasher(SetCookie.algorithm, secret)
      .update(value)
      .digest('base64')
      .replace(SetCookie.padding, '');

    return `${value}.${signature}`;
  }

  private static check(part: string, pattern: RegExp, text: string): string {
    if (!pattern.test(text)) throw new InvalidCookieError(part);

    return text;
  }

  private static pick(part: string, known: ReadonlyMap<unknown, string>, value: unknown): string {
    const text = known.get(typeof value === 'string' ? value.toLowerCase() : value);

    if (text === undefined) throw new InvalidCookieError(part);

    return text;
  }

  private static formatDate(date: Date): string {
    if (Number.isNaN(date.getTime())) throw new InvalidCookieError('expires');

    return date.toUTCString();
  }
}
