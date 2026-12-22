import { Stream } from 'node:stream';

import type { AnyListener } from '../../types/response.ts';
import { LazyBase } from './lazy-base.ts';

// A Stream, as Nest stops the streams of a handler only for a response that is one
const LazyEmitter: typeof Stream = LazyBase.skipConstructor(Stream);

/**
 * An emitter that learns of each new listener.
 *
 * Why: most requests have none, so following the client starts with the first one.
 */
export abstract class WatchedEmitter extends LazyEmitter {
  // once() ends here too
  public override on(event: string | symbol, listener: AnyListener): this {
    this.watch(event);
    super.on(event, listener);

    return this;
  }

  public override addListener(event: string | symbol, listener: AnyListener): this {
    return this.on(event, listener);
  }

  // prependOnceListener() ends here too
  public override prependListener(event: string | symbol, listener: AnyListener): this {
    this.watch(event);
    super.prependListener(event, listener);

    return this;
  }

  /** Runs before each new listener; an error refuses it. */
  protected abstract watch(event: string | symbol): void;
}
