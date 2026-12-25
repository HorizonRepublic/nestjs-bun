import { AsyncResource } from 'node:async_hooks';

import { ExecutionContextHost } from '@nestjs/core/internal';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import { Reply } from '../adapters/utils/reply.ts';
import type { RouteCallback, RouteErrors, RoutePlan } from '../types/nest-route.ts';
import type { NextFunction, RouteHandler } from '../types/route.ts';
import { HttpContext } from './http-context.ts';
import { InterceptedCall } from './intercepted-call.ts';
import { RouteGuards } from './route-guards.ts';
import { RouteResult } from './route-result.ts';

/** Runs the guards, interceptors, pipes and handler of one route, and answers. */
export class RouteCall {
  private static readonly scopeName = 'nest-route';

  public constructor(
    private readonly plan: RoutePlan,
    private readonly controller: object,
    private readonly callback: RouteCallback,
    private readonly errors: RouteErrors,
  ) {}

  /** What the router calls. */
  public createHandler(): RouteHandler {
    return (request, response, next) => this.start(request, response, next);
  }

  /** In an async scope of its own, so that no store a guard enters is left to the next request. */
  private start(request: BunHttpRequest, response: BunHttpResponse, next: NextFunction): unknown {
    return new AsyncResource(RouteCall.scopeName).runInAsyncScope(() =>
      this.run(request, response, next),
    );
  }

  private run(request: BunHttpRequest, response: BunHttpResponse, next: NextFunction): unknown {
    const { guards } = this.plan;
    let admission: Promise<void> | null = null;

    try {
      if (guards.length > 0) {
        admission = RouteGuards.ask(guards, this.createContext(request, response, next));
      }
    } catch (error) {
      this.fail(error, request, response, next);

      return undefined;
    }

    if (admission === null) return this.serve(request, response, next);

    return admission.then(
      () => this.serve(request, response, next),
      (error: unknown) => {
        this.fail(error, request, response, next);
      },
    );
  }

  // The answer waits for a microtask, in which a handler may still set a header
  private serve(
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): Promise<unknown> | undefined {
    const { plan } = this;
    const { metadata, router } = plan;
    let result: unknown;

    try {
      router.applicationRef.status(response, metadata.httpStatusCode);

      if (metadata.hasCustomHeaders) {
        router.responseController.setHeaders(response, metadata.responseHeaders);
      }

      if (plan.interceptors.length > 0) {
        return this.intercept(request, response, next);
      }

      result = this.callController(request, response, next);
    } catch (error) {
      this.failAnswer(error, request, response, next);

      return undefined;
    }

    return Promise.resolve(result).then(
      (value) => this.answer(value, request, response, next),
      (error: unknown) => {
        this.failAnswer(error, request, response, next);
      },
    );
  }

  private intercept(
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): Promise<unknown> {
    const call = new InterceptedCall(
      this.plan,
      this.createContext(request, response, next),
      request,
      response,
      () => this.callController(request, response, next),
    );

    return call.run().then(undefined, (error: unknown) => {
      this.failAnswer(error, request, response, next);
    });
  }

  /** Pipes first, then the method of the controller. */
  private callController(
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): unknown {
    const { params } = this.plan;

    if (params === null) return Reflect.apply(this.callback, this.controller, []);

    const values = params.read(request, response, next);

    return values instanceof Promise
      ? values.then((read) => Reflect.apply(this.callback, this.controller, read))
      : Reflect.apply(this.callback, this.controller, values);
  }

  private answer(
    value: unknown,
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): unknown {
    const { plan } = this;

    try {
      if (!RouteResult.isStream(value, plan)) {
        if (plan.handlesResponse) return undefined;

        const { applicationRef } = plan.router;

        if (plan.adapterMethods?.isReplyOriginal(applicationRef)) request.forget();

        const sending = applicationRef.reply(response, value);

        if (!Reply.isThenable(sending)) return undefined;

        return Promise.resolve(sending).catch((error: unknown) => {
          this.failAnswer(error, request, response, next);
        });
      }
    } catch (error) {
      this.failAnswer(error, request, response, next);

      return undefined;
    }

    return plan.metadata
      .fnHandleResponse(value, response, request, undefined, [])
      .then(undefined, (error: unknown) => {
        this.failAnswer(error, request, response, next);
      });
  }

  private createContext(
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): HttpContext {
    return new HttpContext([request, response, next], this.plan.classRef, this.callback);
  }

  // The type of the answer does not describe the error that is sent in its place
  private failAnswer(
    error: unknown,
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): void {
    const { metadata, router } = this.plan;

    if (metadata.hasCustomContentType) router.responseController.removeContentHeaders(response);

    this.fail(error, request, response, next);
  }

  private fail(
    error: unknown,
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): void {
    request.show();
    this.errors.next(error, new ExecutionContextHost([request, response, next]));
  }
}
