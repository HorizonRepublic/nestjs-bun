import type { AnsweringAdapter } from '../types/nest-route.ts';

/** The methods of an adapter as this package made them, to notice a tool that replaced one. */
export class AdapterMethods {
  private readonly methods: ReadonlyMap<PropertyKey, unknown>;

  // Asked for each request, so not looked up in the map
  private readonly reply: unknown;
  private readonly setHeader: unknown;
  private readonly status: unknown;

  public constructor(private readonly base: object) {
    this.methods = AdapterMethods.list(base);
    this.reply = this.methods.get('reply');
    this.setHeader = this.methods.get('setHeader');
    this.status = this.methods.get('status');
  }

  /** False also for a class of its own, whose methods get the request. */
  public isOriginal(adapter: object): boolean {
    return (
      Object.getPrototypeOf(adapter) === this.base &&
      [...this.methods].every(([name, method]) => Reflect.get(adapter, name) === method)
    );
  }

  /** For a request: whether those that get its response are still the same. */
  public isReplyOriginal(adapter: AnsweringAdapter): boolean {
    return (
      adapter.reply === this.reply &&
      adapter.status === this.status &&
      adapter.setHeader === this.setHeader
    );
  }

  /** Its methods as functions of their own, for code that takes them from another object. */
  public static bind(adapter: object): Record<string, unknown> {
    const methods = AdapterMethods.list(Object.getPrototypeOf(adapter) ?? {});

    // Looked up at the call, as a tool may replace it
    const call =
      (name: PropertyKey) =>
      (...args: unknown[]): unknown =>
        Reflect.apply(Reflect.get(adapter, name), adapter, args);

    methods.delete('constructor');

    return Object.fromEntries([...methods.keys()].map((name) => [String(name), call(name)]));
  }

  private static list(base: object): Map<PropertyKey, unknown> {
    const methods = new Map<PropertyKey, unknown>();
    let owner: object | null = base;

    while (owner !== null && owner !== Object.prototype) {
      for (const name of Reflect.ownKeys(owner)) {
        const value: unknown = Object.getOwnPropertyDescriptor(owner, name)?.value;

        if (typeof value === 'function' && !methods.has(name)) methods.set(name, value);
      }

      const next: unknown = Object.getPrototypeOf(owner);

      owner = typeof next === 'object' ? next : null;
    }

    return methods;
  }
}
