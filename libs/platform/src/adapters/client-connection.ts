import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { RequestServer } from '../types/request.ts';
import type { BunHttpServer } from './bun-http-server.ts';
import { WatchedEmitter } from './utils/watched-emitter.ts';

/**
 * The part of a socket that Nest and libraries read, and watch to stop work once the client has left.
 *
 * @publicApi
 */
export class ClientConnection extends WatchedEmitter {
  private static readonly closeEvent = 'close';

  // Never comes, but libraries listen for it next to "close"
  private static readonly errorEvent = 'error';

  /**
   * What Bun fires on a request's signal once its client has left
   *
   * @internal
   */
  public static readonly abortEvent = 'abort';

  private static readonly https = 'https';

  private cachedAddress: Bun.SocketAddress | null = null;
  private isFollowed = false;

  // Out of sight of JSON and logs, which would print the whole application with a request
  readonly #server: BunHttpServer | null;

  /** @internal */
  public constructor(
    private readonly request: Request,
    private readonly bunServer: RequestServer,
    server: BunHttpServer | null,
  ) {
    super();
    this.#server = server;
  }

  /** That of the adapter which took the request: libraries tell applications apart by it. */
  public get server(): BunHttpServer | null {
    return this.#server;
  }

  // Kept, as Bun forgets it once the request is answered
  private get address(): Bun.SocketAddress | null {
    this.rememberAddress();

    return this.cachedAddress;
  }

  /**
   * Asks Bun now, as it no longer knows later.
   *
   * @internal
   */
  public rememberAddress(): void {
    this.cachedAddress ??= this.bunServer.requestIP(this.request);
  }

  public get remoteAddress(): string | undefined {
    return this.address?.address;
  }

  public get remotePort(): number | undefined {
    return this.address?.port;
  }

  public get remoteFamily(): string | undefined {
    return this.address?.family;
  }

  /** Undefined without TLS, as on a plain socket of Node. */
  public get encrypted(): true | undefined {
    return this.bunServer.protocol === ClientConnection.https ? true : undefined;
  }

  public get destroyed(): boolean {
    return this.request.signal.aborted;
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

    this.request.signal.addEventListener(
      ClientConnection.abortEvent,
      () => {
        this.emit(ClientConnection.closeEvent);
      },
      { once: true },
    );
  }
}
