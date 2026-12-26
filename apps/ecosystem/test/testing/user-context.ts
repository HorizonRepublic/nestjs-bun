import type { ClsModuleOptions } from 'nestjs-cls';

/** Keeps the user that a request names in its header in the context of the request. */
export abstract class UserContext {
  public static readonly header = 'x-user';
  public static readonly key = 'user';

  public static readonly options: Pick<ClsModuleOptions, 'global' | 'middleware'> = {
    global: true,
    middleware: {
      mount: true,
      setup: (cls, request: { headers: Record<string, string> }): void => {
        cls.set(UserContext.key, request.headers[UserContext.header]);
      },
    },
  };
}
