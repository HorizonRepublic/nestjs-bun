import type { Readable } from 'node:stream';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BodyParser } from '../body-parser/body-parser.ts';

/**
 * Decides whether a parser takes a request with a body.
 *
 * @publicApi
 */
export type BodyMatcher = (request: BunHttpRequest) => boolean;

/**
 * What every body parser takes, named after NodeAdapter's options.
 *
 * @publicApi
 */
export interface BunBodyParserOptions {
  /** Largest body, in bytes or as "500kb" or "1mb"; `Infinity` takes any. "100kb" by default. */
  limit?: number | string;

  /** Media types to parse: "text/csv", "text/*", "+json", a file extension, or a function. */
  type?: string | readonly string[] | BodyMatcher;

  /** Takes gzip, deflate, br and zstd, true by default; the limit counts what comes out. */
  inflate?: boolean;
}

/** A function of `node:zlib`. */
export type Decompress = (
  bytes: Uint8Array,
  options: { maxOutputLength: number },
  callback: (error: NodeJS.ErrnoException | null, result: Buffer) => void,
) => void;

/** The bytes of `zstdDecompress()`, and how many it has read. */
export interface ZstdResult {
  readonly buffer: Buffer;
  readonly engine: { readonly bytesWritten: number };
}

/**
 * Options of `app.useBodyParser('json')`.
 *
 * @publicApi
 */
export interface BunJsonParserOptions extends BunBodyParserOptions {
  /** Takes only objects and arrays, true by default. */
  strict?: boolean;

  /** Passed to `JSON.parse()`. */
  reviver?: Parameters<typeof JSON.parse>[1];
}

/**
 * Options of `app.useBodyParser('text')`.
 *
 * @publicApi
 */
export interface BunTextParserOptions extends BunBodyParserOptions {
  /** Charset of a body that names none, "utf-8" by default. */
  defaultCharset?: string;
}

/**
 * Parses the text of a form; what it returns becomes `req.body`.
 *
 * @publicApi
 */
export type FormParser = (text: string) => unknown;

/**
 * Options of `app.useBodyParser('urlencoded')`.
 *
 * @publicApi
 */
export interface BunUrlencodedParserOptions extends BunBodyParserOptions {
  /** Only false: for nested forms, set `parser`. */
  extended?: boolean;

  /** Parses forms with a function of yours, such as `(text) => qs.parse(text)`; flat by default. */
  parser?: FormParser;

  /** Most fields a form may have, 1000 by default. */
  parameterLimit?: number;

  /** Charset of a form that names none: "utf-8", the default, or "iso-8859-1". */
  defaultCharset?: string;

  /** Lets a "utf8" field with a check mark, as Rails sends, choose the charset; drops the field. */
  charsetSentinel?: boolean;

  /** Reads "&#9786;" as a character, in a form of iso-8859-1. */
  interpretNumericEntities?: boolean;
}

/**
 * The parsers of `app.useBodyParser()` and the options of each.
 *
 * @publicApi
 */
export interface BunBodyParserOptionsMap {
  json: BunJsonParserOptions;
  text: BunTextParserOptions;
  raw: BunBodyParserOptions;
  urlencoded: BunUrlencodedParserOptions;
}

/**
 * What `app.useBodyParser()` can be asked to read.
 *
 * @publicApi
 */
export type BunBodyParserType = keyof BunBodyParserOptionsMap;

/** A body that middleware may read as well, and how many bytes of it have come so far. */
export type SharedBody = Readable & { readonly receivedSize: number };

/** The parser a Content-Type leads to, with the charset it names. */
export interface BodyMatch {
  readonly parser: BodyParser;
  readonly charset: string;
}
