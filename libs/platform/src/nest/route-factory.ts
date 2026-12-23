import { Logger } from '@nestjs/common';
import type { PipeTransform } from '@nestjs/common';
import { STATIC_CONTEXT } from '@nestjs/core/internal';

import { HeaderSet } from '../adapters/utils/header-set.ts';
import type {
  CreateRouteArguments,
  CreateScopedRouteArguments,
  NestExplorer,
  NestHeader,
  NestParam,
  NestRouterContext,
  RouteCallback,
  RoutePlan,
} from '../types/nest-route.ts';
import type { RouteHandler } from '../types/route.ts';
import { NestParts } from './nest-parts.ts';
import { RouteCall } from './route-call.ts';
import { RouteParams } from './route-params.ts';
import { ScopedRoute } from './scoped-route.ts';

/** Makes the handlers of routes for the adapters that asked for it. */
export class RouteFactory {
  private static readonly contextType = 'http';
  private static readonly replying = ['reply', 'setHeader', 'status'] as const;
  private static readonly logger = new Logger(RouteFactory.name);
  private static readonly adapters = new WeakMap<object, object>();
  private static readonly warned = new WeakSet<object>();
  private static installed: Promise<boolean> | null = null;

  private constructor(private readonly parts: NestParts) {}

  /** Has to be done before Nest registers the routes. */
  public static async serve(adapter: object, base: object): Promise<void> {
    RouteFactory.adapters.set(adapter, base);
    RouteFactory.installed ??= RouteFactory.install();

    if (!(await RouteFactory.installed)) RouteFactory.warn(adapter);
  }

  private static async install(): Promise<boolean> {
    const parts = await NestParts.load();

    if (parts === null) return false;

    const factory = new RouteFactory(parts);
    const { explorer } = parts;
    // oxlint-disable-next-line typescript/unbound-method -- applied to the explorer each time
    const { createCallbackProxy, createRequestScopedHandler } = explorer;

    Object.assign(explorer, {
      createCallbackProxy(this: NestExplorer, ...args: CreateRouteArguments): RouteHandler {
        return factory.create(this, args) ?? Reflect.apply(createCallbackProxy, this, args);
      },
      createRequestScopedHandler(
        this: NestExplorer,
        ...args: CreateScopedRouteArguments
      ): RouteHandler {
        return (
          factory.createScoped(this, args) ?? Reflect.apply(createRequestScopedHandler, this, args)
        );
      },
    });

    return true;
  }

  private static warn(adapter: object): void {
    if (RouteFactory.warned.has(adapter)) return;

    RouteFactory.warned.add(adapter);

    RouteFactory.logger.log(
      '"fastRoutes" is off: not for this version of Nest, or a tool changed it',
    );
  }

  /** Null for a route that Nest has to run itself. */
  private create(explorer: NestExplorer, args: CreateRouteArguments): RouteHandler | null {
    const [instance, callback, , moduleKey, , contextId = STATIC_CONTEXT, inquirerId] = args;

    if (contextId !== STATIC_CONTEXT || !this.isServed(explorer)) return null;

    const plan = this.plan(explorer.executionContextCreator, args);

    if (plan === null) return null;

    const errors = explorer.exceptionsFilter.create(
      instance,
      callback,
      moduleKey,
      contextId,
      inquirerId,
    );

    return new RouteCall(plan, instance, callback, errors).createHandler();
  }

  private createScoped(
    explorer: NestExplorer,
    args: CreateScopedRouteArguments,
  ): RouteHandler | null {
    if (!this.isServed(explorer)) return null;

    const router = explorer.executionContextCreator;

    return new ScopedRoute(explorer, args, {
      make: (route) => this.plan(router, route),
      isCurrent: (plan, route) => RouteFactory.isCurrent(plan, router, route),
    }).createHandler();
  }

  private isServed({ executionContextCreator, routerProxy }: NestExplorer): boolean {
    const { applicationRef } = executionContextCreator;

    if (!RouteFactory.adapters.has(applicationRef)) return false;
    if (this.parts.isKnown(executionContextCreator, routerProxy)) return true;

    RouteFactory.warn(applicationRef);

    return false;
  }

  /** Nest itself finds what belongs to a route, in its own order. */
  private plan(router: NestRouterContext, args: CreateRouteArguments): RoutePlan | null {
    const [instance, callback, methodName, moduleKey, requestMethod] = args;
    const { 5: contextId = STATIC_CONTEXT, 6: inquirerId } = args;

    const metadata = router.getMetadata(
      instance,
      callback,
      methodName,
      moduleKey,
      requestMethod,
      RouteFactory.contextType,
    );

    if (metadata.isSseHandler || RouteFactory.isRendered(router, callback)) return null;

    const params = router.contextUtils.mergeParamsMetatypes(
      metadata.getParamsMetadata(moduleKey, contextId, inquirerId),
      metadata.paramtypes,
    );

    const target = [instance, callback, moduleKey, contextId, inquirerId] as const;
    const pipes = router.pipesContextCreator.create(...target);

    router.contextUtils.warnOnMissingParamtypes(
      instance,
      methodName,
      metadata.paramtypes,
      pipes,
      params.filter(({ type }) => router.isPipeable(type)),
    );

    RouteFactory.fixHeaders(metadata.responseHeaders);

    const { destroyUnsentBody, getClassRef, isStreamingBody, listenForStreamError } = this.parts;
    const guards = router.guardsContextCreator.create(...target);
    const interceptors = router.interceptorsContextCreator.create(...target);
    const reader = new RouteParams(params, pipes, metadata.argsLength, router);

    return {
      router,
      metadata,
      classRef: getClassRef(instance),
      guards,
      interceptors,
      showsRequest:
        guards.length > 0 ||
        interceptors.length > 0 ||
        reader.showsRequest ||
        RouteFactory.isExtended(router.applicationRef),
      pipes: RouteFactory.listPipes(pipes, params),
      handlesResponse: router.isResponseHandled(instance, methodName, params),
      params: params.length === 0 ? null : reader,
      isStreamingBody,
      listenForStreamError,
      destroyUnsentBody,
    };
  }

  private static fixHeaders(headers: readonly NestHeader[]): void {
    for (const { name, value } of headers) {
      if (typeof value === 'string') HeaderSet.fix(name, value);
    }
  }

  // Methods of its own get the response, and with it the request
  private static isExtended(adapter: object): boolean {
    const base = RouteFactory.adapters.get(adapter);

    return (
      Object.getPrototypeOf(adapter) !== base ||
      RouteFactory.replying.some((method) => Object.hasOwn(adapter, method))
    );
  }

  private static isRendered(router: NestRouterContext, callback: RouteCallback): boolean {
    return Boolean(router.reflectRenderTemplate(callback) ?? router.reflectRedirect(callback));
  }

  /** Whether Nest would run the same guards, interceptors and pipes for this request. */
  private static isCurrent(
    plan: RoutePlan,
    router: NestRouterContext,
    [
      instance,
      callback,
      ,
      moduleKey,
      ,
      contextId = STATIC_CONTEXT,
      inquirerId,
    ]: CreateRouteArguments,
  ): boolean {
    const target = [instance, callback, moduleKey, contextId, inquirerId] as const;
    const params = plan.metadata.getParamsMetadata(moduleKey, contextId, inquirerId);

    return (
      RouteFactory.isEqual(plan.guards, router.guardsContextCreator.create(...target)) &&
      RouteFactory.isEqual(
        plan.interceptors,
        router.interceptorsContextCreator.create(...target),
      ) &&
      RouteFactory.isEqual(
        plan.pipes,
        RouteFactory.listPipes(router.pipesContextCreator.create(...target), params),
      )
    );
  }

  private static listPipes(
    pipes: readonly PipeTransform[],
    params: readonly NestParam[],
  ): readonly PipeTransform[] {
    return [...pipes, ...params.flatMap((param) => param.pipes)];
  }

  private static isEqual(left: readonly unknown[], right: readonly unknown[]): boolean {
    return left.length === right.length && left.every((item, index) => item === right[index]);
  }
}
