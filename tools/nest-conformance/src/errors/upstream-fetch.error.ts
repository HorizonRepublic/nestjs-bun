/** GitHub did not return what the sync needs: an HTTP error, a truncated tree or no planned files. */
export class UpstreamFetchError extends Error {
  public override readonly name = 'UpstreamFetchError';

  public constructor(url: string, problem: string) {
    super(
      `${url}: ${problem}. Check the tag and try again; set GITHUB_TOKEN if GitHub rate-limits you.`,
    );
  }
}
