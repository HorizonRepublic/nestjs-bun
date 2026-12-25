import { HttpStatus } from '@nestjs/common';

import type { HttpError } from '../../types/response.ts';

/** Errors shaped like those of the `http-errors` package, which most middleware throws. */
export abstract class HttpErrors {
  public static readonly lowest: number = HttpStatus.BAD_REQUEST;
  public static readonly lowestServerError: number = HttpStatus.INTERNAL_SERVER_ERROR;

  /** A 5xx one is a server fault: it stays as it is, so Nest logs it. */
  public static isClientError(error: unknown): error is HttpError {
    return (
      error instanceof Error &&
      'expose' in error &&
      typeof error.expose === 'boolean' &&
      'statusCode' in error &&
      typeof error.statusCode === 'number' &&
      'status' in error &&
      error.status === error.statusCode &&
      error.statusCode < HttpErrors.lowestServerError
    );
  }
}
