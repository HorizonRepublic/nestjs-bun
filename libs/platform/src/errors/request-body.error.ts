import type { HttpStatus } from '@nestjs/common';

import type { BodyErrorOptions } from '../types/body-error.ts';
import { InvalidBodyError } from './invalid-body.error.ts';

/** A request body the adapter refuses; it reaches exception filters as an HttpException. */
export class RequestBodyError extends Error {
  public override readonly name = 'RequestBodyError';

  /** What the "body-parser" package calls them, by which error middleware tells them apart. */
  public static readonly types = {
    aborted: 'request.aborted',
    charset: 'charset.unsupported',
    encoding: 'encoding.unsupported',
    length: 'request.size.invalid',
    parameters: 'parameters.too.many',
    stream: 'stream.error',
    tooLarge: 'entity.too.large',
  } as const;

  public readonly type: string | undefined;

  /** May be set, as error middleware often begins with `error.status = error.status || 500`. */
  public status: HttpStatus;

  // As in errors of the http-errors package, which error middleware reads
  public readonly expose = true;

  public constructor(
    public readonly statusCode: HttpStatus,
    message: string,
    { type, details = {}, ...options }: BodyErrorOptions = {},
  ) {
    super(message, options);
    this.type = type;
    this.status = statusCode;

    // Not to be listed: they come from the client, and whatever logs an error would show them
    for (const [name, value] of Object.entries(details)) {
      Object.defineProperty(this, name, { value, writable: true, configurable: true });
    }
  }

  /** Whether an error is about the body of a request: this one, or one that is a SyntaxError. */
  public static isOne(error: unknown): error is RequestBodyError | InvalidBodyError {
    return error instanceof RequestBodyError || error instanceof InvalidBodyError;
  }
}
