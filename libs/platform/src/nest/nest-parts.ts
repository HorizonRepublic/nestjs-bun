import type { Type } from '@nestjs/common';

import type { NestExplorer, NestRouterContext } from '../types/nest-route.ts';

interface Owner {
  readonly prototype: object;
}

type Method = readonly [owner: string, name: string];

/** What routes need from inside of Nest; null where Nest is not as expected. */
export class NestParts {
  private static readonly known: ReadonlySet<string> = new Set([
    '2f019c05456c6cb8c3219e5ddc3015f1',
    '5612af06fc8f64a0f24e2afa9c6d68aa',
    '779f44826cae9fe65d88a81c2b9d1e96',
    '628e8321162c95f91b142aa7b2cd76e4',
    '4ae41ec52f0fad34267a7e411ab22cad',
    '5983499a3f9280a33f5c69bb035b4e4b',
  ]);

  private static readonly comments = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

  private static readonly tokens = /(?<!\.)\.\s*[a-zA-Z_$][\w$]*|[\w$]+|[^\s;,'"`]/g;

  private static readonly word = /^[\w$]*[a-zA-Z_$][\w$]*$/;

  private static readonly keywords: ReadonlySet<string> = new Set(
    'async await break case catch continue delete do else finally for if in instanceof new return super switch this throw try typeof while yield'.split(
      ' ',
    ),
  );

  private static readonly imported =
    /^\.(?:AsyncResource|EmptyError|Observable|StreamableFile|finished|from|isObservable|lastValueFrom|mergeAll|of|takeUntil|tap)$/;

  private static readonly native = '[native code]';

  // Tools that trace requests replace some of these, and have to see every request
  private static readonly methods: readonly Method[] = [
    ['RouterExecutionContext', 'create'],
    ['RouterExecutionContext', 'createGuardsFn'],
    ['RouterExecutionContext', 'createPipesFn'],
    ['RouterExecutionContext', 'createHandleResponseFn'],
    ['RouterExecutionContext', 'getMetadata'],
    ['RouterExecutionContext', 'exchangeKeysForValues'],
    ['RouterExecutionContext', 'getParamValue'],
    ['RouterExecutionContext', 'observeHandlerResult'],
    ['RouterProxy', 'createProxy'],
    ['RouteParamsFactory', 'exchangeKeyForValue'],
    ['RouterResponseController', 'apply'],
    ['RouterResponseController', 'setStatus'],
    ['RouterResponseController', 'transformToResult'],
    ['ExecutionContextHost', 'switchToHttp'],
    ['ExecutionContextHost', 'getArgByIndex'],
    ['GuardsConsumer', 'tryActivate'],
    ['GuardsConsumer', 'createContext'],
    ['GuardsConsumer', 'pickResult'],
    ['InterceptorsConsumer', 'intercept'],
    ['InterceptorsConsumer', 'createContext'],
    ['InterceptorsConsumer', 'transformDeferred'],
    ['PipesConsumer', 'apply'],
    ['PipesConsumer', 'applyPipes'],
  ];

  private static loading: Promise<NestParts | null> | null = null;

  // Ours by now, so the ones of Nest are kept
  private readonly created: readonly unknown[];
  private seen: readonly unknown[] = [];
  private isSeenKnown = false;

  private constructor(
    private readonly owners: ReadonlyMap<string, Owner>,
    public readonly explorer: NestExplorer,
    public readonly getClassRef: (instance: object) => Type,
    public readonly isStreamingBody: (value: unknown) => boolean,
    public readonly listenForStreamError: (value: unknown) => void,
    public readonly destroyUnsentBody: (value: unknown) => void,
  ) {
    this.created = [
      Reflect.get(explorer, 'createCallbackProxy'),
      Reflect.get(explorer, 'createRequestScopedHandler'),
    ];
  }

  /** The same for all applications, as it has to be read before anything is replaced. */
  public static load(): Promise<NestParts | null> {
    // Another version may keep them elsewhere, which must not stop the start
    NestParts.loading ??= NestParts.read().catch(() => null);

    return NestParts.loading;
  }

  private static async read(): Promise<NestParts> {
    const [internal, explorer, context, proxy, params, reply, classes, bodies, unsent] =
      await Promise.all([
        import('@nestjs/core/internal'),
        import('@nestjs/core/router/router-explorer.js'),
        import('@nestjs/core/router/router-execution-context.js'),
        import('@nestjs/core/router/router-proxy.js'),
        import('@nestjs/core/router/route-params-factory.js'),
        import('@nestjs/core/router/router-response-controller.js'),
        import('@nestjs/core/helpers/class-ref-registry.js'),
        import('@nestjs/core/router/streaming-body.js'),
        import('@nestjs/core/helpers/destroy-unsent-body.js'),
      ]);

    const owners = new Map<string, Owner>([
      ['RouterExplorer', explorer.RouterExplorer],
      ['RouterExecutionContext', context.RouterExecutionContext],
      ['RouterProxy', proxy.RouterProxy],
      ['RouteParamsFactory', params.RouteParamsFactory],
      ['RouterResponseController', reply.RouterResponseController],
      ['ExecutionContextHost', internal.ExecutionContextHost],
      ['GuardsConsumer', internal.GuardsConsumer],
      ['InterceptorsConsumer', internal.InterceptorsConsumer],
      ['PipesConsumer', internal.PipesConsumer],
    ]);

    return new NestParts(
      owners,
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- its own types keep them private
      explorer.RouterExplorer.prototype as unknown as NestExplorer,
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the class of an instance
      (instance) => classes.getClassRef(instance) as Type,
      (value) => bodies.isStreamingBody(value),
      bodies.listenForStreamError,
      unsent.destroyUnsentBody,
    );
  }

  /** Whether Nest is as we know it, and nothing has replaced a part of it. */
  public isKnown(router: NestRouterContext, routerProxy: object): boolean {
    const functions = this.listFunctions();

    if (functions.some((method, index) => method !== this.seen[index])) {
      this.seen = functions;
      this.isSeenKnown = NestParts.known.has(NestParts.takePrint(functions));
    }

    return (
      this.isSeenKnown &&
      this.isUntouched('RouterExecutionContext', router) &&
      this.isUntouched('RouterProxy', routerProxy) &&
      this.isUntouched('RouteParamsFactory', router.paramsFactory) &&
      this.isUntouched('RouterResponseController', router.responseController) &&
      this.isUntouched('GuardsConsumer', router.guardsConsumer) &&
      this.isUntouched('InterceptorsConsumer', router.interceptorsConsumer) &&
      this.isUntouched('PipesConsumer', router.pipesConsumer)
    );
  }

  private listFunctions(): readonly unknown[] {
    const methods = NestParts.methods.map(([owner, name]): unknown =>
      Reflect.get(this.owners.get(owner)?.prototype ?? {}, name),
    );

    return [...this.created, ...methods];
  }

  // A single object may have been given a method of its own
  private isUntouched(name: string, object: object): boolean {
    return (
      Object.getPrototypeOf(object) === this.owners.get(name)?.prototype &&
      Reflect.ownKeys(object).every((key) => typeof Reflect.get(object, key) !== 'function')
    );
  }

  private static takePrint(functions: readonly unknown[]): string {
    const outlines = functions.map((method) => {
      const text = typeof method === 'function' ? Function.prototype.toString.call(method) : '';

      if (text === '' || text.includes(NestParts.native)) return crypto.randomUUID();

      const tokens = text.replace(NestParts.comments, '').match(NestParts.tokens) ?? [];

      return tokens
        .map((token) => token.replace(/\s/g, ''))
        .filter((token) => NestParts.isLasting(token))
        .join(' ');
    });

    return new Bun.CryptoHasher('sha256').update(outlines.join('\n')).digest('hex').slice(0, 32);
  }

  private static isLasting(token: string): boolean {
    if (NestParts.word.test(token)) return NestParts.keywords.has(token);

    return !NestParts.imported.test(token);
  }

  /** What tells this version of Nest from others. */
  public get print(): string {
    return NestParts.takePrint(this.listFunctions());
  }
}
