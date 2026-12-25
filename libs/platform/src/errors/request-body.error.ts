import type { HttpStatus } from '@nestjs/common';

/** A request body the adapter refuses; it reaches exception filters as an HttpException. */
export class RequestBodyError extends Error {
  public override readonly name = 'RequestBodyError';

  // As in errors of the http-errors package, which error middleware reads
  public readonly expose = true;

  public constructor(
    public readonly statusCode: HttpStatus,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }

  public get status(): HttpStatus {
    return this.statusCode;
  }
}
