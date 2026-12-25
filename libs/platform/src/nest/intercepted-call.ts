import { AsyncResource } from 'node:async_hooks';

import { Logger } from '@nestjs/common';
import type { CallHandler, NestInterceptor } from '@nestjs/common';

import { EmptyError, from, isObservable, mergeAll, Observable, of, tap } from 'rxjs';
import type { ObservableInput, Subscriber, TeardownLogic } from 'rxjs';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import { Reply } from '../adapters/utils/reply.ts';
import type { RoutePlan } from '../types/nest-route.ts';
import type { HttpContext } from './http-context.ts';
import { RouteResult } from './route-result.ts';

/** What an interceptor gets as `next`. */
class NextHandler implements CallHandler {
  public last: Observable<unknown> | null = null;
  public scope: AsyncResource | null = null;

  public constructor(
    private readonly call: InterceptedCall,
    private readonly level: number,
  ) {}

  // Its own property, as some code takes it off the object
  public readonly handle = (): Observable<unknown> => {
    // An interceptor may call it inside AsyncLocalStorage.run()
    const scope = new AsyncResource('interceptor-scope');

    this.scope = scope;

    this.last = new Observable((subscriber) =>
      scope.runInAsyncScope(() => this.call.subscribe(this.level, subscriber)),
    );

    return this.last;
  };
}

/** One request on its way through the interceptors of a route. */
export class InterceptedCall {
  private static readonly gone = Symbol('gone');
  private static readonly logger = new Logger(InterceptedCall.name);

  // The streams of the handler, which an interceptor may replace or drop
  private readonly streams: unknown[] = [];
  private streamScope: AsyncResource | null = null;
  private running = 0;
  private stopWatching: (() => void) | null = null;
  private leave: (() => void) | null = null;
  private hasLeft = false;

  public constructor(
    private readonly plan: RoutePlan,
    private readonly context: HttpContext,
    private readonly request: BunHttpRequest,
    private readonly response: BunHttpResponse,
    private readonly callController: () => unknown,
  ) {}

  public async run(): Promise<void> {
    let value: unknown;

    try {
      value = await this.enter(0);
    } catch (error) {
      this.dropStreams();

      throw error;
    } finally {
      this.stopWatching?.();
    }

    if (value !== InterceptedCall.gone) await this.answer(value);
  }

  /** The result of one level: an interceptor, or the handler after the last. */
  private enter(level: number): unknown {
    const interceptor = this.plan.interceptors[level];

    if (interceptor === undefined) return this.callHandler();

    const next = new NextHandler(this, level + 1);
    const returned: unknown = interceptor.intercept(this.context, next);

    return isObservable(returned)
      ? this.follow(returned, next, level)
      : Promise.resolve(returned).then((late) => this.follow(late, next, level));
  }

  private follow(returned: unknown, { last, scope }: NextHandler, level: number): unknown {
    if (returned === last && scope !== null) {
      return scope.runInAsyncScope(() => this.enter(level + 1));
    }

    return this.collect(isObservable(returned) ? returned : InterceptedCall.open(returned));
  }

  private static open(source: unknown): Observable<unknown> {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- it throws for anything else
    return from(source as ObservableInput<unknown>);
  }

  private async callHandler(): Promise<unknown> {
    const value = this.keep(await this.settleHandler());

    return isObservable(value) ? this.collect(value) : value;
  }

  private async settleHandler(): Promise<unknown> {
    this.running++;

    try {
      return await this.callController();
    } finally {
      this.running--;
    }
  }

  /** The same for a level whose Observable somebody has subscribed to. */
  public subscribe(level: number, subscriber: Subscriber<unknown>): TeardownLogic {
    const interceptor = this.plan.interceptors[level];

    if (interceptor === undefined) return this.emitHandler(subscriber);

    try {
      return this.subscribeTo(interceptor, level, subscriber);
    } catch (error) {
      subscriber.error(error);

      return undefined;
    }
  }

  private subscribeTo(
    interceptor: NestInterceptor,
    level: number,
    subscriber: Subscriber<unknown>,
  ): TeardownLogic {
    const next = new NextHandler(this, level + 1);
    const returned: unknown = interceptor.intercept(this.context, next);

    if (returned === next.last && next.scope !== null) {
      return next.scope.runInAsyncScope(() => this.subscribe(level + 1, subscriber));
    }

    const source = isObservable(returned)
      ? returned
      : from(Promise.resolve(returned).then(InterceptedCall.openLate)).pipe(mergeAll());

    return source.subscribe(subscriber);
  }

  private static openLate(this: void, source: unknown): Observable<unknown> {
    return isObservable(source) ? source : InterceptedCall.open(source);
  }

  // The value comes in a microtask, never while somebody still subscribes
  private emitHandler(subscriber: Subscriber<unknown>): TeardownLogic {
    const emit = async (): Promise<void> => {
      try {
        const value = this.keep(await this.settleHandler());

        if (subscriber.closed) this.plan.destroyUnsentBody(value);
        else if (isObservable(value)) subscriber.add(value.subscribe(subscriber));
        else {
          subscriber.next(value);
          subscriber.complete();
        }
      } catch (error) {
        if (!subscriber.closed) {
          InterceptedCall.tryTeardown(() => {
            subscriber.error(error);
          });
        }
      }
    };

    void emit();

    return undefined;
  }

  // Remembers streams, so that none is left open when it is not sent
  private keep(value: unknown): unknown {
    if (!RouteResult.isStream(value, this.plan)) return value;

    const { plan, streams } = this;

    if (plan.isStreamingBody(value)) this.streamScope = new AsyncResource('StreamingBody');

    if (!isObservable(value)) {
      plan.router.trackHandlerStream(value, streams);

      return value;
    }

    this.watchClient();

    return value.pipe(
      tap((emitted) => {
        plan.router.trackHandlerStream(emitted, streams);
      }),
    );
  }

  // Only what the handler itself emits stops when the client leaves
  private watchClient(): void {
    if (this.stopWatching !== null) return;

    const watch = this.plan.router
      .fromClientDisconnect(this.request, this.response, () => undefined)
      .subscribe(() => {
        this.hasLeft = true;
        this.leave?.();
      });

    this.stopWatching = (): void => {
      watch.unsubscribe();
    };
  }

  // The last value, as Nest answers with one
  private collect(source: Observable<unknown>): Promise<unknown> {
    // Before the handler had anything to stop
    if (this.hasLeft) {
      this.dropStreams();

      return Promise.resolve(InterceptedCall.gone);
    }

    return new Promise((resolve, reject) => {
      let last: unknown;
      let hasValue = false;

      const subscription = source.subscribe({
        next: (value) => {
          last = value;
          hasValue = true;
          this.plan.listenForStreamError(value);
        },
        error: reject,
        complete: () => {
          if (hasValue) resolve(last);
          else reject(new EmptyError());
        },
      });

      this.leave = (): void => {
        InterceptedCall.tryTeardown(() => {
          subscription.unsubscribe();
        });

        this.plan.destroyUnsentBody(last);
        this.dropStreams();
        resolve(InterceptedCall.gone);
      };
    });
  }

  // A finalize() of the application may throw, where nobody would catch it
  private static tryTeardown(run: () => void): void {
    try {
      run();
    } catch (error) {
      InterceptedCall.logger.error(error);
    }
  }

  private dropStreams(): void {
    const { destroyUnsentBody, router } = this.plan;

    for (const stream of this.streams) destroyUnsentBody(stream);

    if (this.running > 0) router.settleHandlerStreams(this.streams, destroyUnsentBody);
  }

  private async answer(value: unknown): Promise<void> {
    const { plan, request, response, streams } = this;

    if (plan.handlesResponse) return;

    if (streams.length === 0 && !RouteResult.isStream(value, plan)) {
      // A handler that an interceptor did not wait for may still open one
      if (this.running > 0) {
        plan.router.settleHandlerStreams(streams, (stream) => {
          plan.router.releaseOnceResponseIsOver([stream], request, response);
        });
      }

      const sending = plan.router.applicationRef.reply(response, value);

      if (Reply.isThenable(sending)) await sending;

      return;
    }

    // One that an interceptor made is a value like any other
    const result = isObservable(value) ? of(value) : value;

    const send = (): Promise<unknown> =>
      plan.metadata.fnHandleResponse(result, response, request, undefined, streams);

    // A generator reads in the async context it was returned in
    await (this.streamScope === null ? send() : this.streamScope.runInAsyncScope(send));
  }
}
