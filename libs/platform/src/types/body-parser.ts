import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BodyParser } from '../body-parser/body-parser.ts';

/** Decides whether a parser takes a request with a body. */
export type BodyMatcher = (request: BunHttpRequest) => boolean;

/** What every body parser takes, named after NodeAdapter's options. */
export interface BunBodyParserOptions {
  /** Largest body, in bytes or as "500kb" or "1mb"; `Infinity` takes any. "100kb" by default. */
  limit?: number | string;

  /** Media types to parse: "text/csv", "text/*", "+json", a file extension, or a function. */
  type?: string | readonly string[] | BodyMatcher;
}

export interface BunJsonParserOptions extends BunBodyParserOptions {
  /** Takes only objects and arrays, true by default. */
  strict?: boolean;

  /** Passed to `JSON.parse()`. */
  reviver?(this: void, key: string, value: unknown): unknown;
}

export interface BunTextParserOptions extends BunBodyParserOptions {
  /** Charset of a body that names none, "utf-8" by default. */
  defaultCharset?: string;
}

/** The parsers of `app.useBodyParser()` and the options of each. */
export interface BunBodyParserOptionsMap {
  json: BunJsonParserOptions;
  text: BunTextParserOptions;
  raw: BunBodyParserOptions;
}

export type BunBodyParserType = keyof BunBodyParserOptionsMap;

/** The parser a Content-Type leads to, with the charset it names. */
export interface BodyMatch {
  readonly parser: BodyParser;
  readonly charset: string;
}
