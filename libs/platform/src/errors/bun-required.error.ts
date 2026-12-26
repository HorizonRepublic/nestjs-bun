/** Thrown when the package is loaded by Node.js, as Jest and `nest start` do. */
export class BunRequiredError extends Error {
  public override readonly name = 'BunRequiredError';

  public constructor() {
    super(
      '@nestjs-bun/platform runs on Bun 1.5 or newer only: start the application with "bun src/main.ts" and the tests with "bun test".',
    );
  }
}
