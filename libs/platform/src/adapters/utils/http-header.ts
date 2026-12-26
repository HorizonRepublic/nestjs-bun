/** Header names, lower-case as Headers stores them: those the adapter knows, and which are valid. */
export abstract class HttpHeader {
  // RFC 9110: a token
  private static readonly token = /^[\w!#$%&'*+.^`|~-]+$/;

  public static readonly contentType = 'content-type';
  public static readonly contentLength = 'content-length';
  public static readonly contentTypeOptions = 'x-content-type-options';
  public static readonly contentSecurityPolicy = 'content-security-policy';
  public static readonly upgrade = 'upgrade';
  public static readonly contentDisposition = 'content-disposition';
  public static readonly contentEncoding = 'content-encoding';
  public static readonly contentLanguage = 'content-language';
  public static readonly contentRange = 'content-range';
  public static readonly acceptRanges = 'accept-ranges';
  public static readonly cacheControl = 'cache-control';
  public static readonly etag = 'etag';
  public static readonly lastModified = 'last-modified';
  public static readonly transferEncoding = 'transfer-encoding';
  public static readonly location = 'location';
  public static readonly host = 'host';
  public static readonly connection = 'connection';
  public static readonly accept = 'accept';
  public static readonly allow = 'allow';
  public static readonly vary = 'vary';
  public static readonly cookie = 'cookie';
  public static readonly setCookie = 'set-cookie';
  public static readonly origin = 'origin';
  public static readonly requestHeaders = 'access-control-request-headers';
  public static readonly allowOrigin = 'access-control-allow-origin';
  public static readonly allowCredentials = 'access-control-allow-credentials';
  public static readonly allowMethods = 'access-control-allow-methods';
  public static readonly allowHeaders = 'access-control-allow-headers';
  public static readonly exposeHeaders = 'access-control-expose-headers';
  public static readonly maxAge = 'access-control-max-age';
  public static readonly forwardedFor = 'x-forwarded-for';
  public static readonly forwardedHost = 'x-forwarded-host';
  public static readonly forwardedProto = 'x-forwarded-proto';
  public static readonly referer = 'referer';
  public static readonly referrer = 'referrer';
  public static readonly range = 'range';
  public static readonly ifRange = 'if-range';

  /** Whether a text can be the name of a header. */
  public static isName(text: string): boolean {
    return HttpHeader.token.test(text);
  }
}
