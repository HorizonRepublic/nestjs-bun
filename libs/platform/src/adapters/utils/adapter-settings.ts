import { BadRequestException } from '@nestjs/common';

import { InvalidAdapterOptionError } from '../../errors/invalid-adapter-option.error.ts';
import { RouteLadder } from '../../router/route-ladder.ts';
import { RouteTable } from '../../router/route-table.ts';
import type { BunAdapterOptions, PlatformType, QueryParser } from '../../types/options.ts';
import { BunHttpServer } from '../bun-http-server.ts';
import { ProxyTrust } from '../proxy-trust.ts';
import { HttpErrors } from './http-errors.ts';
import { OptionNames } from './option-names.ts';
import { QueryString } from './query.ts';
import { TimeLimits } from './time-limits.ts';

/** The options of the adapter, checked, with the defaults for those not given. */
export class AdapterSettings {
  private static readonly platformTypes: readonly unknown[] = ['bun', 'node', 'express'];

  private static readonly queryRefusal = 'The query string is not valid';

  private static readonly names = new OptionNames<BunAdapterOptions>('BunAdapter', {
    querystringParser: true,
    maxParamLength: true,
    maxPathSegments: true,
    shutdownTimeout: true,
    idleTimeout: true,
    bodyTimeout: true,
    trustProxy: true,
    platformType: true,
    fastRoutes: true,
  });

  public readonly parseQuery: QueryParser;
  public readonly limits: TimeLimits;
  public readonly proxies: ReturnType<typeof ProxyTrust.fromOption>;
  public readonly platformType: PlatformType;
  public readonly maxParamLength: number;
  public readonly maxPathSegments: number;
  public readonly shutdownTimeout: number;
  public readonly fastRoutes: boolean;

  public constructor(options: BunAdapterOptions) {
    AdapterSettings.names.assertKnown(options);

    const {
      platformType = 'node',
      maxParamLength = RouteTable.defaultMaxParamLength,
      maxPathSegments = RouteLadder.defaultMaxPathSegments,
      shutdownTimeout = BunHttpServer.defaultShutdownTimeout,
    } = options;

    const { highestMaxPathSegments: highest } = RouteLadder;
    const { check } = AdapterSettings;

    this.parseQuery = AdapterSettings.readParser(options.querystringParser);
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

  private static readParser(given: QueryParser | undefined): QueryParser {
    // It refuses nothing, so requests need not pay for the guard below
    if (given === undefined) return (query) => QueryString.parseRequestQuery(query);

    const parse = AdapterSettings.check(
      'querystringParser',
      given,
      typeof given === 'function',
      'a function that takes the query string',
    );

    // Called alone, so that no object of the options becomes its "this"
    return (query) => {
      try {
        return parse(query);
      } catch (error) {
        // As for a form: the client learns nothing of the parser, which the cause keeps for logs
        throw HttpErrors.isRefusal(error)
          ? new BadRequestException(AdapterSettings.queryRefusal, { cause: error })
          : error;
      }
    };
  }

  private static readFastRoutes({ fastRoutes = true }: BunAdapterOptions): boolean {
    const isSwitch = typeof fastRoutes === 'boolean';

    return AdapterSettings.check('fastRoutes', fastRoutes, isSwitch, 'true or false');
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
