import { HttpStatus } from '@nestjs/common';

import type { HttpError } from '../../types/response.ts';

/** Errors shaped like those of the `http-errors` package, which most middleware throws. */
export abstract class HttpErrors {
  public static readonly lowest: number = HttpStatus.BAD_REQUEST;
  private static readonly highest = 599;
  public static readonly lowestServerError: number = HttpStatus.INTERNAL_SERVER_ERROR;

  /** Whether it is the status of an error: any other would make a success of one, or cannot be sent. */
  public static isStatus(status: unknown): boolean {
    return (
      Number.isInteger(status) &&
      Number(status) >= HttpErrors.lowest &&
      Number(status) <= HttpErrors.highest
    );
  }

  /** Whether an error names what to answer, as those of `http-errors` do. */
  public static hasStatus(error: unknown): boolean {
    return HttpErrors.isStatus(Reflect.get(Object(error), 'statusCode'));
  }

  /** One of a parser or a decoder, such as express.json(): without the status it is a mistake in code. */
  public static isMalformedInput(error: unknown): error is Error {
    const isOfInput = error instanceof SyntaxError || error instanceof URIError;

    return isOfInput && Reflect.get(error, 'status') === HttpStatus.BAD_REQUEST;
  }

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
