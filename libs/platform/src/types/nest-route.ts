import type { ExecutionContext, NestInterceptor, PipeTransform, Type } from '@nestjs/common';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import type { AdapterMethods } from '../nest/adapter-methods.ts';
import type { NextFunction, RouteHandler } from './route.ts';

// Nest gives no types for these

/** What a handler or an enhancer is called with. */
type RouteArguments = [request: BunHttpRequest, response: BunHttpResponse, next: NextFunction];

export interface Guard {
  canActivate(context: ExecutionContext): unknown;
}

export interface NestParam {
  readonly index: number;
  readonly type: number | string;
  readonly data: unknown;
  readonly metatype?: unknown;
  readonly schema?: unknown;
  readonly pipes: readonly PipeTransform[];
  extractValue(...args: RouteArguments): unknown;
}

/** One of `@Header()`; a function gives a value for each answer. */
export interface NestHeader {
  readonly name: string;
  readonly value: unknown;
}

interface NestRouteMetadata {
  readonly argsLength: number;
  readonly isSseHandler: boolean;
  readonly paramtypes: readonly unknown[];
  readonly httpStatusCode: number;
  readonly responseHeaders: readonly NestHeader[];
  readonly hasCustomHeaders: boolean;
  readonly hasCustomContentType: boolean;
  getParamsMetadata(moduleKey: string, contextId: object, inquirerId?: string): NestParam[];
  fnHandleResponse(
    result: unknown,
    response: BunHttpResponse,
    request: BunHttpRequest,
    notifier: undefined,
    streams: unknown[],
  ): Promise<unknown>;
}

/** Finds the guards, pipes or interceptors of a route. */
interface EnhancerCreator<Enhancer> {
  create(
    instance: object,
    callback: RouteCallback,
    moduleKey: string,
    contextId: object,
    inquirerId?: string,
  ): Enhancer[];
}

/** What an answer goes through. */
export interface AnsweringAdapter {
  status(response: BunHttpResponse, statusCode: number): void;

  /** Gives a promise when the answer may still fail, as with a `send()` that middleware has made async. */
  reply(response: BunHttpResponse, body: unknown, statusCode?: number): unknown;
  setHeader(response: BunHttpResponse, name: string, value: string): void;
}

export interface NestRouterContext {
  readonly applicationRef: AnsweringAdapter;
  readonly paramsFactory: object;
  readonly guardsConsumer: object;
  readonly pipesConsumer: object;
  readonly interceptorsConsumer: object;
  readonly guardsContextCreator: EnhancerCreator<Guard>;
  readonly pipesContextCreator: EnhancerCreator<PipeTransform>;
  readonly interceptorsContextCreator: EnhancerCreator<NestInterceptor>;
  readonly contextUtils: {
    mergeParamsMetatypes(params: NestParam[], paramtypes: readonly unknown[]): NestParam[];
    warnOnMissingParamtypes(
      instance: object,
      methodName: string,
      paramtypes: readonly unknown[],
      pipes: readonly PipeTransform[],
      params: readonly NestParam[],
    ): void;
  };
  readonly responseController: {
    setHeaders(response: BunHttpResponse, headers: readonly NestHeader[]): void;
    removeContentHeaders(response: BunHttpResponse): void;
  };
  getMetadata(
    instance: object,
    callback: RouteCallback,
    methodName: string,
    moduleKey: string,
    requestMethod: number,
    contextType: string,
  ): NestRouteMetadata;
  isPipeable(type: number | string): boolean;
  isResponseHandled(instance: object, methodName: string, params: readonly NestParam[]): boolean;
  reflectRedirect(callback: RouteCallback): unknown;
  reflectRenderTemplate(callback: RouteCallback): unknown;
  trackHandlerStream(value: unknown, streams: unknown[]): void;
  settleHandlerStreams(streams: unknown[], release: (stream: unknown) => void): void;
  releaseOnceResponseIsOver(
    streams: unknown[],
    request: BunHttpRequest,
    response: BunHttpResponse,
  ): void;
  fromClientDisconnect(
    request: BunHttpRequest,
    response: BunHttpResponse,
    onDisconnect: () => void,
  ): { subscribe(listener: () => void): { unsubscribe(): void } };
}

export type RouteCallback = (...args: unknown[]) => unknown;

/** Answers with the exception filters of a route. */
export interface RouteErrors {
  next(error: unknown, context: object): void;
}

export type CreateRouteArguments = [
  instance: object,
  callback: RouteCallback,
  methodName: string,
  moduleKey: string,
  requestMethod: number,
  contextId?: object,
  inquirerId?: string,
];

interface ControllerWrapper {
  readonly id: string;
  readonly instance: object;
  isDependencyTreeDurable(): boolean;
}

interface ControllerModule {
  readonly controllers: unknown;
}

export type CreateScopedRouteArguments = [
  wrapper: ControllerWrapper,
  requestMethod: number,
  module: ControllerModule,
  moduleKey: string,
  methodName: string,
];

export interface NestExplorer {
  readonly executionContextCreator: NestRouterContext;
  readonly routerProxy: object;
  readonly exceptionsFilter: {
    create(
      instance: object,
      callback: RouteCallback,
      moduleKey: string,
      contextId?: object,
      inquirerId?: string,
    ): RouteErrors;
  };
  readonly injector: {
    loadPerContext(
      instance: object,
      module: ControllerModule,
      collection: unknown,
      contextId: object,
    ): Promise<object>;
  };
  createCallbackProxy(...args: CreateRouteArguments): RouteHandler;
  createRequestScopedHandler(...args: CreateScopedRouteArguments): RouteHandler;
  getContextId(request: BunHttpRequest, isDurable: boolean): object;
}

/** Reads the arguments of a handler; a promise when a pipe takes its time. */
export interface ParamReader {
  read(...args: RouteArguments): unknown[] | Promise<unknown[]>;
}

/** Makes the plan of a route, and tells whether it still holds for a request. */
export interface RoutePlanner {
  make(this: void, args: CreateRouteArguments): RoutePlan | null;
  isCurrent(this: void, plan: RoutePlan, args: CreateRouteArguments): boolean;
}

/** What is known of a route at startup. */
export interface RoutePlan {
  readonly router: NestRouterContext;
  readonly metadata: NestRouteMetadata;

  /** The class guards and interceptors get from `context.getClass()`. */
  readonly classRef: Type;
  readonly guards: readonly Guard[];
  readonly interceptors: readonly NestInterceptor[];

  /** Those of the route, then those of each parameter. */
  readonly pipes: readonly PipeTransform[];
  readonly handlesResponse: boolean;

  /** Null when a guard, an interceptor, a parameter or the adapter shows the request to others. */
  readonly adapterMethods: AdapterMethods | null;

  /** Null for a handler without parameters. */
  readonly params: ParamReader | null;
  isStreamingBody(this: void, value: unknown): boolean;
  listenForStreamError(this: void, value: unknown): void;
  destroyUnsentBody(this: void, value: unknown): void;
}
