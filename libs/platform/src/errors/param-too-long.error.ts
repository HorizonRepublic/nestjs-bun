import { HttpException, HttpStatus } from '@nestjs/common';

/** A route would take the request, but for the length of a parameter. */
export class ParamTooLongError extends HttpException {
  public constructor() {
    super('Route parameter too long', HttpStatus.URI_TOO_LONG);
  }
}
