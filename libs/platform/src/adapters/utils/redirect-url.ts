/** Prepares the URL of a redirect for the Location header. */
export abstract class RedirectUrl {
  // What a URL cannot hold, and a "%" that starts no escape (the rule of encodeurl)
  private static readonly unsafe =
    /(?:[^\x21\x23-\x3B\x3D\x3F-\x5F\x61-\x7A\x7C\x7E]+|%+(?![0-9A-Fa-f]{2})){1,1024}/g;

  /** Percent-encodes unsafe characters; escapes already there stay as they are. */
  public static encode(url: string): string {
    return url.toWellFormed().replace(RedirectUrl.unsafe, encodeURI);
  }
}
