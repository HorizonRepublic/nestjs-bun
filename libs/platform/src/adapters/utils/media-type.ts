/** Media types the adapter sends or recognises. */
export abstract class MediaType {
  public static readonly json = 'application/json';
  public static readonly plainText = 'text/plain; charset=utf-8';
  public static readonly octetStream = 'application/octet-stream';
}
