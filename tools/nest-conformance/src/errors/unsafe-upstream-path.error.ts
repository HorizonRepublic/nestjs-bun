/** An upstream path would land outside the output folder. */
export class UnsafeUpstreamPathError extends Error {
  public override readonly name = 'UnsafeUpstreamPathError';

  public constructor(path: string) {
    super(`Upstream path "${path}" leaves the output folder; the sync refuses to write it.`);
  }
}
