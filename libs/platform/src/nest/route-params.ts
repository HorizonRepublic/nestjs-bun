import type { ArgumentMetadata, PipeTransform } from '@nestjs/common';
import { RouteParamtypes } from '@nestjs/common/internal';

import type { BunHttpRequest } from '../adapters/bun-http-request.ts';
import type { BunHttpResponse } from '../adapters/bun-http-response.ts';
import { HttpHeader } from '../adapters/utils/http-header.ts';
import type { NestParam, NestRouterContext, ParamReader } from '../types/nest-route.ts';
import type { NextFunction } from '../types/route.ts';

type ParamKind =
  | 'param'
  | 'params'
  | 'query'
  | 'queries'
  | 'header'
  | 'body'
  | 'request'
  | 'response'
  | 'other';

interface Param {
  readonly source: NestParam;

  /** "other" for one that only Nest can read. */
  readonly kind: ParamKind;

  /** The name in `@Param('name')`; empty for all of them. */
  readonly key: string;
  readonly pipes: readonly PipeTransform[];
  readonly isPipeable: boolean;
  readonly place: ArgumentMetadata['type'];
}

/** A value on its way through the pipes. */
interface PipedValue {
  readonly param: Param;
  value: unknown;
  done: number;
}

interface Failure {
  readonly error: unknown;
}

/** Reads the parameters of a handler and runs their pipes. */
export class RouteParams implements ParamReader {
  private static readonly headerName = /^[\w!#$%&'*+.^`|~-]+$/;

  // These give more than a value of the request
  private static readonly showing: ReadonlySet<ParamKind> = new Set([
    'request',
    'response',
    'other',
  ]);
  private static readonly rejectedByPipes = Symbol.for('nestjs:rejected-by-pipes');

  private static readonly places: ReadonlyMap<unknown, ArgumentMetadata['type']> = new Map<
    unknown,
    ArgumentMetadata['type']
  >([
    [RouteParamtypes.BODY, 'body'],
    [RouteParamtypes.RAW_BODY, 'body'],
    [RouteParamtypes.PARAM, 'param'],
    [RouteParamtypes.QUERY, 'query'],
  ]);

  private static readonly named: ReadonlyMap<unknown, ParamKind> = new Map<unknown, ParamKind>([
    [RouteParamtypes.HEADERS, 'header'],
    [RouteParamtypes.PARAM, 'param'],
    [RouteParamtypes.QUERY, 'query'],
  ]);

  private static readonly whole: ReadonlyMap<unknown, ParamKind> = new Map<unknown, ParamKind>([
    [RouteParamtypes.BODY, 'body'],
    [RouteParamtypes.PARAM, 'params'],
    [RouteParamtypes.QUERY, 'queries'],
    [RouteParamtypes.REQUEST, 'request'],
    [RouteParamtypes.RESPONSE, 'response'],
  ]);

  private readonly params: readonly Param[];

  public constructor(
    params: readonly NestParam[],
    pipes: readonly PipeTransform[],
    private readonly length: number,
    router: Pick<NestRouterContext, 'isPipeable'>,
  ) {
    this.params = params.map((source) => {
      const isPipeable = router.isPipeable(source.type);

      return {
        ...RouteParams.locate(source),
        source,
        pipes: isPipeable ? [...pipes, ...source.pipes] : [],
        isPipeable,
        place: RouteParams.places.get(source.type) ?? 'custom',
      };
    });
  }

  private static locate({ data, type }: NestParam): Pick<Param, 'kind' | 'key'> {
    if (!data) return { kind: RouteParams.whole.get(type) ?? 'other', key: '' };

    const kind = RouteParams.named.get(type);

    if (typeof data !== 'string' || kind === undefined) return { kind: 'other', key: '' };
    if (kind !== 'header') return { kind, key: data };

    const name = data.toLowerCase();

    // A list, or a name that no header can have
    const isPlain = name !== HttpHeader.setCookie && RouteParams.headerName.test(name);

    return isPlain ? { kind, key: name } : { kind: 'other', key: '' };
  }

  /** Whether a handler may get the request, or something that leads to it. */
  public get showsRequest(): boolean {
    return this.params.some(({ kind }) => RouteParams.showing.has(kind));
  }

  /** The arguments of the handler, or a promise of them; throws what a pipe throws. */
  public read(
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): unknown[] | Promise<unknown[]> {
    const values: unknown[] = [];

    for (let index = 0; index < this.length; index++) values.push(undefined);

    try {
      const piped = this.readAll(values, request, response, next);

      return piped === null ? values : RouteParams.runPipes(piped, values, request);
    } catch (error) {
      RouteParams.markRejected(request);

      throw error;
    }
  }

  // Null when every value is final
  private readAll(
    values: unknown[],
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): PipedValue[] | null {
    let piped: PipedValue[] | null = null;
    let unread: Failure | null = null;
    let refused: Failure | null = null;

    for (const param of this.params) {
      let value: unknown;

      try {
        value = RouteParams.readValue(param, request, response, next);
      } catch (error) {
        unread ??= { error };

        continue;
      }

      if (RouteParams.isFinal(param, value, response)) {
        values[param.source.index] = value;

        continue;
      }

      const entry: PipedValue = { param, value, done: 0 };

      if (!RouteParams.isThenable(value)) refused = RouteParams.tryFirst(entry, piped, refused);

      piped ??= [];
      piped.push(entry);
    }

    RouteParams.throwFirst(unread ?? refused, piped);

    return piped;
  }

  private static readValue(
    { key, kind, source }: Param,
    request: BunHttpRequest,
    response: BunHttpResponse,
    next: NextFunction,
  ): unknown {
    switch (kind) {
      case 'param':
        return request.params[key];
      case 'params':
        return request.params;
      case 'query':
        return request.query[key];
      case 'queries':
        return request.query;
      case 'header':
        return request.readRawHeader(key);
      case 'body':
        return request.body;
      case 'request':
        return request;
      case 'response':
        return response;
      case 'other':
      default:
        return source.extractValue(request, response, next);
    }
  }

  private static isWaiting(piped: readonly PipedValue[]): boolean {
    return piped.some(({ value }) => RouteParams.isThenable(value));
  }

  private static isFinal({ isPipeable, pipes }: Param, value: unknown, response: unknown): boolean {
    // The response is no value to wait for, whichever decorator gave it
    return (
      !isPipeable || value === response || (pipes.length === 0 && !RouteParams.isThenable(value))
    );
  }

  // The first pipe of each parameter, then the second of each: the order decides which error wins
  private static runPipes(
    piped: readonly PipedValue[],
    values: unknown[],
    request: BunHttpRequest,
  ): unknown[] | Promise<unknown[]> {
    let rest = piped;

    while (rest.length > 0) {
      if (RouteParams.isWaiting(rest)) {
        return RouteParams.waitForPipes(piped, values, request);
      }

      let refused: Failure | null = null;

      rest = rest.filter(({ done, param }) => done < param.pipes.length);

      for (const entry of rest) refused = RouteParams.tryNext(entry, refused);

      RouteParams.throwFirst(refused, piped);
    }

    for (const { param, value } of piped) values[param.source.index] = value;

    return values;
  }

  private static async waitForPipes(
    piped: readonly PipedValue[],
    values: unknown[],
    request: BunHttpRequest,
  ): Promise<unknown[]> {
    try {
      await Promise.all(piped.map((entry) => RouteParams.finishPipes(entry)));
    } catch (error) {
      RouteParams.markRejected(request);

      throw error;
    }

    for (const { param, value } of piped) values[param.source.index] = value;

    return values;
  }

  private static async finishPipes(entry: PipedValue): Promise<void> {
    entry.value = await entry.value;

    while (entry.done < entry.param.pipes.length) {
      RouteParams.runNext(entry);
      // oxlint-disable-next-line no-await-in-loop -- each pipe gets what the one before gave
      entry.value = await entry.value;
    }
  }

  /** One before it that is not done may fail as well, and then comes first. */
  private static tryFirst(
    entry: PipedValue,
    before: readonly PipedValue[] | null,
    refused: Failure | null,
  ): Failure | null {
    const failure = RouteParams.tryNext(entry, null);
    const isFirst = before?.every((other) => RouteParams.isDone(other)) ?? true;

    if (failure === null || isFirst) return refused ?? failure;

    entry.value = Promise.reject(failure.error);

    return refused;
  }

  private static isDone({ done, param, value }: PipedValue): boolean {
    return done === param.pipes.length && !RouteParams.isThenable(value);
  }

  /** Gives the first failure so far; a parameter that failed is done. */
  private static tryNext(entry: PipedValue, failure: Failure | null): Failure | null {
    try {
      RouteParams.runNext(entry);

      return failure;
    } catch (error) {
      entry.done = entry.param.pipes.length;
      entry.value = undefined;

      return failure ?? { error };
    }
  }

  private static runNext(entry: PipedValue): void {
    const { param } = entry;
    const { data, metatype, schema } = param.source;
    const pipe = param.pipes[entry.done];

    entry.done++;

    // An object of its own for each, which it may change
    const metadata = { metatype, type: param.place, data, schema };

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- passed on as Nest has them
    entry.value = pipe?.transform(entry.value, metadata as ArgumentMetadata);
  }

  private static throwFirst(failure: Failure | null, piped: readonly PipedValue[] | null): void {
    if (failure === null) return;

    // As in Nest the others go on, though nobody waits for them
    void Promise.allSettled((piped ?? []).map((entry) => RouteParams.finishPipes(entry)));

    throw failure.error;
  }

  // Upload interceptors remove their files by it
  private static markRejected(request: BunHttpRequest): void {
    Object.defineProperty(request, RouteParams.rejectedByPipes, {
      value: true,
      configurable: true,
    });
  }

  private static isThenable(value: unknown): value is PromiseLike<unknown> {
    return (
      value !== null &&
      (typeof value === 'object' || typeof value === 'function') &&
      'then' in value &&
      typeof value.then === 'function'
    );
  }
}
