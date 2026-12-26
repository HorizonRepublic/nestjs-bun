/**
 * Where a client keeps what the adapter needs.
 *
 * Why no names: an application keeps state of its own on a client, under any of them. Private fields
 * of JavaScript would not be found through a Proxy.
 */
export abstract class ClientKey {
  public static readonly socket: unique symbol = Symbol('socket');
  public static readonly topicPrefix: unique symbol = Symbol('topicPrefix');
  public static readonly outbox: unique symbol = Symbol('outbox');
  public static readonly queue: unique symbol = Symbol('queue');
  public static readonly goodbye: unique symbol = Symbol('goodbye');
}
