import type { EventEmitter } from 'node:events';
import type { ReadStream } from 'node:fs';

import type { StreamableFile } from '@nestjs/common';

/**
 * One header line, or one line per item.
 *
 * @publicApi
 */
export type HeaderValue = string | number | readonly string[];

/** Bytes a response can carry as they are. */
export type BinaryBody = NodeJS.ArrayBufferView | ArrayBufferLike;

/** The short text a redirect carries for clients that do not follow it. */
export interface RedirectNoteContent {
  readonly contentType: string;
  readonly body: string;
}

/** The body of an answer that tells nothing but its status. */
export interface StatusBody {
  readonly statusCode: number;
  readonly message: string;
}

/** One entry of an Accept header. */
export interface AcceptRange {
  readonly type: string;
  readonly quality: number;
  readonly order: number;
}

/** A media type we can send, with the Accept entry that fits it best. */
export interface AcceptedType extends AcceptRange {
  readonly specificity: number;
}

/** An error of the `http-errors` package, or one shaped like it. */
export interface HttpError extends Error {
  readonly statusCode: number;

  /** Whether the client may see the message. */
  readonly expose: boolean;
}

/** What Node's `response.end()` calls once the answer is on its way. */
export type EndCallback = () => void;

/** What Node's `response.write()` calls once the part is on its way, or was refused. */
export type WriteCallback = (error?: Error | null) => void;

/** The headers `response.writeHead()` takes: an object, or names and values, flat or in pairs. */
export type HeaderList =
  | Readonly<Record<string, HeaderValue>>
  | readonly HeaderValue[]
  | readonly (readonly [name: string, value: HeaderValue])[];

/** What `fs.createReadStream()` gives; Node's types leave out some fields. */
export type FileStream = ReadStream & {
  readonly fd: number | null;
  readonly start?: number;
  readonly end?: number;
};

/** What the error handler of a StreamableFile answers through. */
export type FileErrorResponse = Parameters<StreamableFile['errorHandler']>[1];

/** A listener as Node declares it. */
export type AnyListener = Parameters<EventEmitter['on']>[1];
