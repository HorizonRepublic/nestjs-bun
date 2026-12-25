import type { HttpStatus } from '@nestjs/common';

/** A request body the adapter refuses; it reaches exception filters as an HttpException. */
export class RequestBodyError extends Error {
  public override readonly name = 'RequestBodyError';

  /** What the "body-parser" package calls them, by which error middleware tells them apart. */
  public static readonly types = {
    aborted: 'request.aborted',
    charset: 'charset.unsupported',
    encoding: 'encoding.unsupported',
    invalid: 'entity.parse.failed',
    length: 'request.size.invalid',
    parameters: 'parameters.too.many',
    stream: 'stream.error',
    tooLarge: 'entity.too.large',
  } as const;

  public readonly type: string | undefined;

  // As in errors of the http-errors package, which error middleware reads
  public readonly expose = true;

  public constructor(
    public readonly statusCode: HttpStatus,
    message: string,
    { type, ...options }: ErrorOptions & { readonly type?: string } = {},
  ) {
    super(message, options);
    this.type = type;
  }

  public get status(): HttpStatus {
    return this.statusCode;
  }
}
