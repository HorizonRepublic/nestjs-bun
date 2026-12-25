/**
 * Options of `response.cookie()`, by the names of Express.
 *
 * @publicApi
 */
export interface BunCookieOptions {
  /** Milliseconds the client keeps it. */
  maxAge?: number | null;
  expires?: Date | null;

  /** "/" by default. */
  path?: string | null;
  domain?: string;
  httpOnly?: boolean;
  secure?: boolean;
  partitioned?: boolean;
  priority?: 'high' | 'low' | 'medium';

  /** `true` is the same as "strict". */
  sameSite?: boolean | 'lax' | 'none' | 'strict';

  /** Adds a signature with the secret of cookie-parser. */
  signed?: boolean;

  /** Replaces `encodeURIComponent()`. */
  encode?(value: string): string;
}
