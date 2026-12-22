import { EventEmitter } from 'node:events';

import type { AnyListener } from '../../types/response.ts';

/**
 * What EventEmitter keeps, still empty: its methods make the list at the first listener.
 *
 * Why: its constructor costs each request more than the rest of our response object.
 */
class EmitterState {
  protected readonly _events = undefined;
  protected readonly _eventsCount = 0;
  protected readonly _maxListeners = undefined;
}

Object.setPrototypeOf(EmitterState.prototype, EventEmitter.prototype);

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the prototype now has its methods
const LazyEmitter = EmitterState as unknown as typeof EventEmitter;

/**
 * An emitter that learns of each new listener.
 *
 * Why: most requests have none, so following the client starts with the first one.
 */
export abstract class WatchedEmitter extends LazyEmitter {
  public override on(event: string | symbol, listener: AnyListener): this {
    this.watch(event);
    super.on(event, listener);

    return this;
  }

  public override once(event: string | symbol, listener: AnyListener): this {
    this.watch(event);
    super.once(event, listener);

    return this;
  }

  public override addListener(event: string | symbol, listener: AnyListener): this {
    return this.on(event, listener);
  }

  public override prependListener(event: string | symbol, listener: AnyListener): this {
    this.watch(event);
    super.prependListener(event, listener);

    return this;
  }

  public override prependOnceListener(event: string | symbol, listener: AnyListener): this {
    this.watch(event);
    super.prependOnceListener(event, listener);

    return this;
  }

  /** Runs before each new listener; an error refuses it. */
  protected abstract watch(event: string | symbol): void;
}
