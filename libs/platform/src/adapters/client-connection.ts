import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';

/** The part of a socket Nest watches, to stop an Observable once its client has left. */
export class ClientConnection {
  private static readonly closeEvent = 'close';

  // What Bun fires on a request's signal once its client has left
  private static readonly abortEvent = 'abort';

  public constructor(private readonly signal: AbortSignal) {}

  public get destroyed(): boolean {
    return this.signal.aborted;
  }

  public once(event: string, listener: () => void): this {
    if (event !== ClientConnection.closeEvent) {
      throw new UnsupportedFeatureError(`The "${event}" event of request.socket`);
    }

    this.signal.addEventListener(ClientConnection.abortEvent, listener, { once: true });

    return this;
  }

  public removeListener(_event: string, listener: () => void): this {
    this.signal.removeEventListener(ClientConnection.abortEvent, listener);

    return this;
  }
}
