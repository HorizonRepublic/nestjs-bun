import { HttpStatus } from '@nestjs/common';

/**
 * A body that cannot be parsed. Error middleware written for Express looks for just this:
 * `error instanceof SyntaxError && error.status === 400 && 'body' in error`.
 */
export class InvalidBodyError extends SyntaxError {
  public readonly type = 'entity.parse.failed';
  public readonly statusCode: HttpStatus = HttpStatus.BAD_REQUEST;
  public readonly expose = true;

  /** May be set, as error middleware often begins with `error.status = error.status || 500`. */
  public status: HttpStatus = HttpStatus.BAD_REQUEST;

  /** The text as it came; not listed, so that nothing which logs the error shows it. */
  declare public readonly body: string;

  public constructor(message: string, body: string, cause?: unknown) {
    super(message, cause === undefined ? {} : { cause });
    Object.defineProperty(this, 'body', { value: body, writable: true, configurable: true });
  }
}
