import type { HttpStatus } from '@nestjs/common';

/** A file that cannot be sent, shaped like the errors of the `send` package. */
export class SendFileError extends Error {
  public override readonly name = 'SendFileError';

  // The cause names the path on the server
  public readonly expose = false;
  public readonly status: HttpStatus;

  public constructor(
    public readonly statusCode: HttpStatus,
    message: string,
    public readonly code?: string,
    cause?: unknown,
  ) {
    super(message, { cause });
    this.status = statusCode;
  }
}
