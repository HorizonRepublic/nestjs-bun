/** A subclass overrides a method of WsAdapter that nobody calls here. */
export class UnsupportedMethodError extends Error {
  public override readonly name = 'UnsupportedMethodError';

  public constructor(method: string) {
    super(
      `BunWsAdapter never calls "${method}()"; call it from a "bindMessageHandlers()" of your own, or read messages with "setMessageParser()".`,
    );
  }
}
