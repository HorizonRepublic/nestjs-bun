import type { HttpStatus } from '@nestjs/common';

/** A request body the adapter refuses; it reaches exception filters as an HttpException. */
export class RequestBodyError extends Error {
  public override readonly name = 'RequestBodyError';

  public constructor(
    public readonly statusCode: HttpStatus,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}
