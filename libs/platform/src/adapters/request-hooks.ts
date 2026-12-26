import { Logger } from '@nestjs/common';

import type { Callback } from '../types/callback.ts';
import type { RequestHook, ResponseHook } from '../types/route.ts';
import { BunHttpRequest } from './bun-http-request.ts';
import type { BunHttpResponse } from './bun-http-response.ts';
import { CallbackOnce } from './utils/callback-once.ts';

/** What instrumentation tools run around every request. */
export class RequestHooks {
  private static readonly logger = new Logger(RequestHooks.name);

  // Hooks have it as "this", as on NodeAdapter
  public constructor(private readonly adapter: object) {}

  public onRequest: RequestHook | null = null;
  public onResponse: ResponseHook | null = null;

  /** Calls `done` when the request may go on, or with an error for error middleware and the filters. */
  public start(request: BunHttpRequest, response: BunHttpResponse, done: Callback): void {
    const { onRequest, onResponse } = this;

    if (onResponse !== null) {
      response.once('finish', () => {
        void this.runLast(onResponse, request, response);
      });
    }

    if (onRequest === null) {
      done();

      return;
    }

    request.enterHook();

    CallbackOnce.run(
      (_none, callback) => Reflect.apply(onRequest, this.adapter, [request, response, callback]),
      null,
      (error) => {
        // Express replaces the prototype of what it is handed
        if (request instanceof BunHttpRequest) request.leaveHook();

        done(error);
      },
    );
  }

  // The answer is out, so an error can only be logged
  private async runLast(
    hook: ResponseHook,
    request: BunHttpRequest,
    response: BunHttpResponse,
  ): Promise<void> {
    try {
      await Reflect.apply(hook, this.adapter, [request, response]);
    } catch (error) {
      RequestHooks.logger.error(error);
    }
  }
}
