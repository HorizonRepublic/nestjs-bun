/** Header names the adapter reads or writes, lower-case as Headers stores them. */
export abstract class HttpHeader {
  public static readonly contentType = 'content-type';
  public static readonly location = 'location';
  public static readonly host = 'host';
}
