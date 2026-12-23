/** Request methods that are more than a name to us. */
export abstract class HttpMethod {
  public static readonly get = 'GET';
  public static readonly head = 'HEAD';

  /** Those that ask for a file, its conditions and its ranges. */
  public static readonly reading: ReadonlySet<string> = new Set([HttpMethod.get, HttpMethod.head]);
}
