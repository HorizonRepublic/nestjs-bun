import { InjectStartedError } from '../errors/inject-started.error.ts';
import type {
  InjectCookies,
  InjectDispatch,
  InjectHeaders,
  InjectOptions,
  InjectQuery,
  InjectResponse,
} from '../types/inject.ts';
import { InjectedRequest } from './injected-request.ts';
import { InjectedResponse } from './injected-response.ts';

/**
 * A request of `app.inject()`: await it as it is, or build it call by call first.
 *
 * @example
 * await app.inject('/cats');
 * await app.inject().post('/cats').payload({ name: 'Tom' }).end();
 *
 * @publicApi
 */
export class InjectChain implements Promise<InjectResponse> {
  public readonly [Symbol.toStringTag] = 'InjectChain';

  private settings: InjectOptions;
  private answer: Promise<InjectResponse> | null = null;

  public constructor(
    options: string | InjectOptions,
    private readonly dispatch: InjectDispatch,
  ) {
    // A copy, as the caller may reuse the object before the request goes out
    this.settings = typeof options === 'string' ? { url: options } : { ...options };
    InjectedRequest.assertKnownOptions(this.settings);

    // Sent also when nobody waits for the answer
    if (this.settings.autoStart !== false) {
      process.nextTick(() => {
        // Who awaits the chain later still gets the error
        this.end().catch(() => undefined);
      });
    }
  }

  public get(url: string): this {
    return this.change({ method: 'GET', url });
  }

  public head(url: string): this {
    return this.change({ method: 'HEAD', url });
  }

  public post(url: string): this {
    return this.change({ method: 'POST', url });
  }

  public put(url: string): this {
    return this.change({ method: 'PUT', url });
  }

  public patch(url: string): this {
    return this.change({ method: 'PATCH', url });
  }

  public delete(url: string): this {
    return this.change({ method: 'DELETE', url });
  }

  public trace(url: string): this {
    return this.change({ method: 'TRACE', url });
  }

  public options(url: string): this {
    return this.change({ method: 'OPTIONS', url });
  }

  public headers(headers: InjectHeaders): this {
    return this.change({ headers });
  }

  public query(query: InjectQuery): this {
    return this.change({ query });
  }

  public cookies(cookies: InjectCookies): this {
    return this.change({ cookies });
  }

  public payload(payload: unknown): this {
    return this.change({ payload });
  }

  /** Same as `payload()`. */
  public body(payload: unknown): this {
    return this.payload(payload);
  }

  /** Sends the request, once. */
  public end(): Promise<InjectResponse> {
    this.answer ??= this.send();

    return this.answer;
  }

  // oxlint-disable-next-line unicorn/no-thenable -- awaiting the chain sends it
  public then<Result = InjectResponse, Failure = never>(
    onFulfilled?: ((response: InjectResponse) => Result | PromiseLike<Result>) | null,
    onRejected?: ((reason: unknown) => Failure | PromiseLike<Failure>) | null,
  ): Promise<Result | Failure> {
    return this.end().then(onFulfilled, onRejected);
  }

  public catch<Failure = never>(
    onRejected?: ((reason: unknown) => Failure | PromiseLike<Failure>) | null,
  ): Promise<InjectResponse | Failure> {
    return this.end().catch(onRejected);
  }

  public finally(onFinally?: (() => void) | null): Promise<InjectResponse> {
    return this.end().finally(onFinally);
  }

  private change(options: InjectOptions): this {
    if (this.answer !== null) throw new InjectStartedError();

    this.settings = { ...this.settings, ...options };

    return this;
  }

  private async send(): Promise<InjectResponse> {
    try {
      const response = await this.ask();
      const failure = InjectedRequest.findFailure(this.settings);

      if (failure === undefined) return response;

      throw failure;
    } catch (error) {
      // Of the test, not of the application
      throw InjectedRequest.findFailure(this.settings) ?? error;
    }
  }

  private async ask(): Promise<InjectResponse> {
    const request = InjectedRequest.build(this.settings);

    const { promise: whenRead, resolve } = Promise.withResolvers<boolean>();
    const server = InjectedRequest.buildServer(this.settings, whenRead);

    try {
      const response = await InjectedResponse.read(
        await this.dispatch(request, server),
        request.method,
      );

      resolve(true);

      return response;
    } finally {
      resolve(false);
    }
  }
}
