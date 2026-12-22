import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import { WatchedEmitter } from './utils/watched-emitter.ts';

/** The part of a socket that Nest and libraries watch, to stop work once the client has left. */
export class ClientConnection extends WatchedEmitter {
  private static readonly closeEvent = 'close';

  // Never comes, but libraries listen for it next to "close"
  private static readonly errorEvent = 'error';

  // What Bun fires on a request's signal once its client has left
  private static readonly abortEvent = 'abort';

  private isFollowed = false;

  public constructor(private readonly signal: AbortSignal) {
    super();
  }

  public get destroyed(): boolean {
    return this.signal.aborted;
  }

  public get readable(): boolean {
    return !this.destroyed;
  }

  public get writable(): boolean {
    return !this.destroyed;
  }

  protected override watch(event: string | symbol): void {
    if (event === ClientConnection.errorEvent) return;

    if (event !== ClientConnection.closeEvent) {
      throw new UnsupportedFeatureError(`The "${String(event)}" event of request.socket`);
    }

    if (this.isFollowed) return;

    this.isFollowed = true;

    this.signal.addEventListener(
      ClientConnection.abortEvent,
      () => {
        this.emit(ClientConnection.closeEvent);
      },
      { once: true },
    );
  }
}
