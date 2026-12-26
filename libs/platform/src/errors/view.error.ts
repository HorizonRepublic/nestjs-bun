/**
 * A view cannot be rendered: no engine, one of an unknown kind, or no such file.
 *
 * @publicApi
 */
export class ViewError extends Error {
  public override readonly name = 'ViewError';
}
