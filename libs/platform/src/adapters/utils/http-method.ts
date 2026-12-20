import type { NativeMethod } from '../../types/route.ts';

/** HTTP methods Bun.serve routes natively. */
export abstract class HttpMethod {
  public static readonly get: NativeMethod = 'GET';
  public static readonly post: NativeMethod = 'POST';
  public static readonly put: NativeMethod = 'PUT';
  public static readonly delete: NativeMethod = 'DELETE';
  public static readonly patch: NativeMethod = 'PATCH';
  public static readonly head: NativeMethod = 'HEAD';
  public static readonly options: NativeMethod = 'OPTIONS';

  /** What @All() registers. */
  public static readonly all: readonly NativeMethod[] = [
    HttpMethod.get,
    HttpMethod.post,
    HttpMethod.put,
    HttpMethod.delete,
    HttpMethod.patch,
    HttpMethod.head,
    HttpMethod.options,
  ];
}
