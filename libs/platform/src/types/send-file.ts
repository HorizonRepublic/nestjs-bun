import type { HeaderValue } from './response.ts';

/**
 * What a file that starts with a dot is answered with; "ignore" gives a 404, "deny" a 403.
 *
 * @publicApi
 */
export type DotfilesRule = 'allow' | 'deny' | 'ignore';

/**
 * Options of `response.sendFile()`, by the names of Express.
 *
 * @publicApi
 */
export interface BunSendFileOptions {
  /** The folder a relative path starts from, and cannot leave. */
  root?: string;

  /** "ignore" by default; counts for every folder of the path, too. */
  dotfiles?: DotfilesRule;

  /** Sent with the file, in place of those the response has. */
  headers?: Readonly<Record<string, HeaderValue>>;

  /** How long browsers keep the file: milliseconds, or a text such as "1d". 0 by default. */
  maxAge?: number | string;

  /** Tells browsers not to ask again before `maxAge` is over. Off by default. */
  immutable?: boolean;

  /** Whether to send Cache-Control at all, with `maxAge` and `immutable`. */
  cacheControl?: boolean;
  lastModified?: boolean;
  etag?: boolean;

  /** Whether clients may ask for a part of the file. */
  acceptRanges?: boolean;

  /** What a path that ends with a slash gives; "index.html" by default. */
  index?: string | readonly string[] | false;

  /** Tried in turn when a file is missing: ["html"] finds "about.html" for "about". */
  extensions?: string | readonly string[] | false;

  /** The first byte to send; 0 by default. */
  start?: number;

  /** The last byte to send, itself included; that of the file by default. */
  end?: number;
}

/**
 * Called once the file was handed over, or with what went wrong.
 *
 * @publicApi
 */
export type BunSendFileCallback = (error?: Error) => unknown;

/** The options with their defaults. */
export interface SendFileSettings {
  readonly root: string | null;
  readonly dotfiles: DotfilesRule;
  readonly headers: Readonly<Record<string, HeaderValue>>;

  /** Null when none is sent. */
  readonly cacheControl: string | null;
  readonly hasLastModified: boolean;
  readonly hasEtag: boolean;
  readonly acceptsRanges: boolean;
  readonly index: readonly string[];
  readonly extensions: readonly string[];

  /** The bytes that count as the file; `end` may lie behind it. */
  readonly part: ByteRange;
}

/** Bytes of a file, the last one included. */
export interface ByteRange {
  readonly start: number;
  readonly end: number;
}

/** What a client can compare its copy of a file with. */
export interface FileVersion {
  readonly etag: string;
  readonly lastModified: string;
}
