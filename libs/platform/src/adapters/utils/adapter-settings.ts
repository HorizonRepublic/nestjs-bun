import { InvalidAdapterOptionError } from '../../errors/invalid-adapter-option.error.ts';
import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';
import { RouteLadder } from '../../router/route-ladder.ts';
import { RouteTable } from '../../router/route-table.ts';
import type { BunAdapterOptions, PlatformType, QueryParser } from '../../types/options.ts';
import { BunHttpServer } from '../bun-http-server.ts';
import { ProxyTrust } from '../proxy-trust.ts';
import { QueryString } from './query.ts';
import { TimeLimits } from './time-limits.ts';

/** The options of the adapter, checked, with the defaults for those not given. */
export class AdapterSettings {
  private static readonly platformTypes: readonly unknown[] = ['bun', 'node', 'express'];

  private static readonly knownOptions: Readonly<Record<keyof BunAdapterOptions, true>> = {
    querystringParser: true,
    maxParamLength: true,
    maxPathSegments: true,
    shutdownTimeout: true,
    idleTimeout: true,
    bodyTimeout: true,
    trustProxy: true,
    platformType: true,
    fastRoutes: true,
  };

  public readonly parseQuery: QueryParser;
  public readonly limits: TimeLimits;
  public readonly proxies: ReturnType<typeof ProxyTrust.fromOption>;
  public readonly platformType: PlatformType;
  public readonly maxParamLength: number;
  public readonly maxPathSegments: number;
  public readonly shutdownTimeout: number;
  public readonly fastRoutes: boolean;

  public constructor(options: BunAdapterOptions) {
    AdapterSettings.assertKnown(options);

    const {
      querystringParser = (query: string): Record<string, unknown> =>
        QueryString.parseRequestQuery(query),
      platformType = 'node',
      maxParamLength = RouteTable.defaultMaxParamLength,
      maxPathSegments = RouteLadder.defaultMaxPathSegments,
      shutdownTimeout = BunHttpServer.defaultShutdownTimeout,
    } = options;

    const { highestMaxPathSegments: highest } = RouteLadder;
    const { check } = AdapterSettings;

    const parse = check(
      'querystringParser',
      querystringParser,
      typeof querystringParser === 'function',
      'a function that takes the query string',
    );

    // Called alone, so that no object of the options becomes its "this"
    this.parseQuery = (query): Record<string, unknown> => parse(query);
    this.limits = new TimeLimits(options);
    this.proxies = ProxyTrust.fromOption(options.trustProxy);

    this.platformType = check(
      'platformType',
      platformType,
      AdapterSettings.platformTypes.includes(platformType),
      '"bun", "node" or "express"',
    );

    // As NodeAdapter checks it: NaN and anything below 1 would reject every parameter
    this.maxParamLength = check(
      'maxParamLength',
      maxParamLength,
      typeof maxParamLength === 'number' && maxParamLength >= 1,
      'a number greater than 0',
    );

    this.maxPathSegments = check(
      'maxPathSegments',
      maxPathSegments,
      Number.isInteger(maxPathSegments) && maxPathSegments >= 1 && maxPathSegments <= highest,
      `an integer from 1 to ${highest}`,
    );

    this.shutdownTimeout = check(
      'shutdownTimeout',
      shutdownTimeout,
      typeof shutdownTimeout === 'number' && shutdownTimeout >= 0,
      'milliseconds from 0, or Infinity',
    );

    this.fastRoutes = AdapterSettings.readFastRoutes(options);
  }

  private static readFastRoutes({ fastRoutes = true }: BunAdapterOptions): boolean {
    const isSwitch = typeof fastRoutes === 'boolean';

    return AdapterSettings.check('fastRoutes', fastRoutes, isSwitch, 'true or false');
  }

  // Without types, or from NodeAdapter: a limit that does nothing would be a security hole
  private static assertKnown(options: BunAdapterOptions): void {
    for (const [name, value] of Object.entries(options)) {
      if (value === undefined || Object.hasOwn(AdapterSettings.knownOptions, name)) continue;

      throw new UnsupportedFeatureError(`The option "${name}"`);
    }
  }

  private static check<Value>(
    this: void,
    name: string,
    value: Value,
    isValid: boolean,
    expected: string,
  ): Value {
    if (!isValid) throw new InvalidAdapterOptionError(name, value, expected);

    return value;
  }
}
