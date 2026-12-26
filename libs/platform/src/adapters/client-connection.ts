import { UnsupportedFeatureError } from '../errors/unsupported-feature.error.ts';
import type { BunHttpServerAddress } from '../types/http-server.ts';
import type { IdleConnection } from '../types/idle-connection.ts';
import type { RequestServer } from '../types/request.ts';
import type { BunHttpServer } from './bun-http-server.ts';
import { IdleConnections } from './utils/idle-connections.ts';
import { WatchedEmitter } from './utils/watched-emitter.ts';

/** The answer that a connection carries now. */
interface ConnectionOwner {
  readonly destroyed: boolean;
  readonly isLeaving: boolean;
  readonly closed: boolean;
  readonly isForGateway: boolean;
  readonly writableEnded: boolean;
  readonly writableFinished: boolean;
  once(event: string, listener: () => void): unknown;
  setTimeout(milliseconds: number): unknown;
  destroy(error?: Error): unknown;
  cutOff(error?: Error): void;
}

/**
 * The part of a socket that Nest and libraries read, and watch to stop work once the client has left.
 *
 * @publicApi
 */
export class ClientConnection extends WatchedEmitter implements IdleConnection {
  private static readonly closeEvent = 'close';
  private static readonly timeoutEvent = 'timeout';
  private static readonly finishEvent = 'finish';
  private static readonly lastPartMs = 10;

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
  private isCut = false;
  private isAnnounced = false;
  private isIdle = false;
  private isWaiting = false;

  // Out of sight of JSON and logs, which would print the whole application with a request
  readonly #server: BunHttpServer | null;
  readonly #owner: ConnectionOwner;

  /** @internal */
  public constructor(
    private readonly request: Request,
    private readonly bunServer: RequestServer,
    server: BunHttpServer | null,
    owner: ConnectionOwner,
  ) {
    super();
    this.#server = server;
    this.#owner = owner;
  }

  /** That of the adapter which took the request: libraries tell applications apart by it. */
  public get server(): BunHttpServer | null {
    return this.#server;
  }

  // Kept, as Bun forgets it once the request is answered
  private get peer(): Bun.SocketAddress | null {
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
    return this.peer?.address;
  }

  public get remotePort(): number | undefined {
    return this.peer?.port;
  }

  public get remoteFamily(): string | undefined {
    return this.peer?.family;
  }

  /** Where the server listens; empty when it does not, or not on a port. */
  public address(): BunHttpServerAddress | Record<string, never> {
    const address = this.#server?.address() ?? null;

    return typeof address === 'object' && address !== null ? address : {};
  }

  /** Undefined without TLS, as on a plain socket of Node. */
  public get encrypted(): true | undefined {
    return this.bunServer.protocol === ClientConnection.https ? true : undefined;
  }

  public get destroyed(): boolean {
    return this.isCut || this.isIdle || this.request.signal.aborted || this.hasLostAnswer;
  }

  /**
   * The time limit of the answer under way, as Bun counts none for the whole connection:
   * calls back, and cuts the answer if the callback has not sent it.
   */
  public setTimeout(milliseconds: number, callback?: () => void): this {
    this.#owner.setTimeout(milliseconds);

    // As in Node: 0 takes the callback back
    if (callback !== undefined) {
      this.removeListener(ClientConnection.timeoutEvent, callback);

      if (milliseconds > 0) this.once(ClientConnection.timeoutEvent, callback);
    }

    return this;
  }

  /** @internal */
  public announceTimeout(): void {
    this.emit(ClientConnection.timeoutEvent);
  }

  /** Bun sends small parts at once anyway. */
  public setNoDelay(_isOn?: boolean): this {
    return this;
  }

  /** Bun decides about it for the whole server. */
  public setKeepAlive(_isOn?: boolean, _delay?: number): this {
    return this;
  }

  // Cut by the request, the response or a time limit
  private get hasLostAnswer(): boolean {
    const { destroyed, isLeaving, writableFinished } = this.#owner;

    return destroyed && !isLeaving && !writableFinished;
  }

  /** Cuts the connection with the answer under way; after an answer Bun keeps it for the next one. */
  public destroy(error?: Error): this {
    if (this.destroyed) return this;

    this.isCut = true;
    this.cutAnswer(error);

    // Later, as in Node: whoever destroys it may add its listener after that
    process.nextTick(() => {
      this.runOutside(() => {
        this.announceClose();
      });
    });

    return this;
  }

  /**
   * Cuts the connection, once an answer that has ended is out. What is written here by hand is lost:
   * send it with the response.
   */
  public end(_last?: unknown): this {
    const { writableEnded, writableFinished } = this.#owner;

    if (!writableEnded || writableFinished) return this.destroy();

    this.#owner.once(ClientConnection.finishEvent, () => {
      this.destroy();
    });

    return this;
  }

  /** Cuts the connection, as half an answer by hand would look whole; use the response. */
  public write(_part?: unknown): boolean {
    this.destroy();

    return false;
  }

  private cutAnswer(error?: Error): void {
    const owner = this.#owner;

    if (!owner.writableEnded) {
      owner.destroy(error);

      return;
    }

    // Its last part gets a moment to leave; a client that reads slowly would hold it for long
    setTimeout(() => {
      if (!owner.writableFinished) owner.cutOff(error);
    }, ClientConnection.lastPartMs);
  }

  /**
   * For events that tell of a cut: on Node they come from the system, whoever has caused it.
   *
   * @internal
   */
  public runOutside(act: () => void): void {
    if (this.bunServer.runAsArrived !== undefined) this.bunServer.runAsArrived(act);
    else if (this.#server === null) act();
    else this.#server.runOutside(this.bunServer, act);
  }

  // Once, whoever closed it
  private announceClose(): void {
    if (this.isAnnounced) return;

    this.isAnnounced = true;
    this.emit(ClientConnection.closeEvent);
  }

  public get readable(): boolean {
    return !this.destroyed;
  }

  public get writable(): boolean {
    return !this.destroyed;
  }

  /** @internal */
  public get hasServerStopped(): boolean {
    return this.#server?.hasStopped ?? false;
  }

  /** @internal */
  public get isAwaited(): boolean {
    return this.listenerCount(ClientConnection.closeEvent) > 0;
  }

  // Bun forgets a request that it has answered, so whoever still listens would never hear of an end
  private waitIdle(): void {
    const { writableFinished, isForGateway } = this.#owner;

    if (!writableFinished || isForGateway || this.isWaiting) return;

    this.isWaiting = true;
    IdleConnections.add(this);
  }

  /** @internal */
  public leaveIdle(): void {
    this.isWaiting = false;
  }

  /** @internal */
  public endIdle(): void {
    this.isIdle = true;

    this.runOutside(() => {
      this.announceClose();
    });
  }

  protected override watch(event: string | symbol): void {
    if (event === ClientConnection.errorEvent || event === ClientConnection.timeoutEvent) return;

    if (event !== ClientConnection.closeEvent) {
      throw new UnsupportedFeatureError(`The "${String(event)}" event of request.socket`);
    }

    // Each time: an earlier listener may be gone by now
    if (this.#owner.closed) this.waitIdle();

    if (this.isFollowed) return;

    this.isFollowed = true;

    this.#owner.once(ClientConnection.closeEvent, () => {
      if (this.hasLostAnswer) this.announceClose();
      else if (this.isAwaited) this.waitIdle();
    });

    this.request.signal.addEventListener(
      ClientConnection.abortEvent,
      () => {
        this.announceClose();
      },
      { once: true },
    );
  }
}
