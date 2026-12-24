import { ExecutionContextHost } from '@nestjs/core/internal';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import type {
  CreateRouteArguments,
  CreateScopedRouteArguments,
  NestExplorer,
  RouteCallback,
  RouteErrors,
  RoutePlan,
  RoutePlanner,
} from '../types/nest-route.ts';
import type { NextFunction, RouteHandler } from '../types/route.ts';
import { RouteCall } from './route-call.ts';

/** A route whose controller is made anew for each request, or for each tenant. */
export class ScopedRoute {
  // Undefined until the first request, null when Nest has to run it
  private plan: RoutePlan | null | undefined = undefined;
  private failures: RouteErrors | null = null;
  private readonly isDurable: boolean;

  public constructor(
    private readonly explorer: NestExplorer,
    private readonly route: CreateScopedRouteArguments,
    private readonly planner: RoutePlanner,
  ) {
    this.isDurable = route[0].isDependencyTreeDurable();
  }

  public createHandler(): RouteHandler {
    return (request, response, next) => this.run(request, response, next);
  }

  private async run(
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): Promise<void> {
    const { explorer } = this;
    const [{ id, instance }, requestMethod, module, moduleKey, methodName] = this.route;

    // A provider may take it
    request.show();

    try {
      const contextId = explorer.getContextId(request, this.isDurable);

      const controller = await explorer.injector.loadPerContext(
        instance,
        module,
        module.controllers,
        contextId,
      );

      const args: CreateRouteArguments = [
        controller,
        ScopedRoute.pickMethod(controller, methodName),
        methodName,
        moduleKey,
        requestMethod,
        contextId,
        id,
      ];

      await this.createHandlerFor(args)(request, response, next);
    } catch (error) {
      // Before there was a controller, whose own filters answer otherwise
      this.failures ??= explorer.exceptionsFilter.create(
        instance,
        ScopedRoute.pickMethod(instance, methodName),
        moduleKey,
      );

      this.failures.next(error, new ExecutionContextHost([request, response, next]));
    }
  }

  private createHandlerFor(args: CreateRouteArguments): RouteHandler {
    this.plan = this.findPlan(args);

    if (this.plan === null) return this.explorer.createCallbackProxy(...args);

    const [controller, callback, , moduleKey, , contextId, inquirerId] = args;
    const { exceptionsFilter } = this.explorer;

    return new RouteCall(this.plan, controller, callback, {
      next: (error, context): void => {
        exceptionsFilter
          .create(controller, callback, moduleKey, contextId, inquirerId)
          .next(error, context);
      },
    }).createHandler();
  }

  // One that differs once, as with a guard made for each request, is left to Nest for good
  private findPlan(args: CreateRouteArguments): RoutePlan | null {
    const { make, isCurrent } = this.planner;

    if (this.plan === undefined) return make(args);

    return this.plan !== null && isCurrent(this.plan, args) ? this.plan : null;
  }

  private static pickMethod(controller: object, methodName: string): RouteCallback {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Nest found it by its decorator
    return Reflect.get(controller, methodName) as RouteCallback;
  }
}
