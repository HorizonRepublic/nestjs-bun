import type { HttpStatus } from '@nestjs/common';

/**
 * A file that cannot be sent, shaped like the errors of the `send` package.
 *
 * @publicApi
 */
export class SendFileError extends Error {
  public override readonly name = 'SendFileError';

  public static readonly directoryCode = 'EISDIR';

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

  /** Whether a path led to a folder; also for the errors of Node's file system. */
  public static isDirectory(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === SendFileError.directoryCode
    );
  }
}
