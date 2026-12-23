/** The application does not run on BunAdapter, so nothing can hand its clients over. */
export class MissingBunServerError extends Error {
  public override readonly name = 'MissingBunServerError';

  public constructor() {
    super('BunIoAdapter needs an application on BunAdapter of @nestjs-bun/platform.');
  }
}
