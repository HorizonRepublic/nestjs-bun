/** The build left no styles or no script for code blocks. */
export class MissingCodeAssetsError extends Error {
  public override readonly name = 'MissingCodeAssetsError';

  public constructor() {
    super('No page links the styles and the script of code blocks');
  }
}
