/** Header names the adapter reads or writes, lower-case as Headers stores them. */
export abstract class HttpHeader {
  public static readonly contentType = 'content-type';
  public static readonly contentLength = 'content-length';
  public static readonly contentEncoding = 'content-encoding';
  public static readonly transferEncoding = 'transfer-encoding';
  public static readonly location = 'location';
  public static readonly host = 'host';
  public static readonly accept = 'accept';
  public static readonly vary = 'vary';
  public static readonly setCookie = 'set-cookie';
  public static readonly referer = 'referer';
  public static readonly referrer = 'referrer';
}
