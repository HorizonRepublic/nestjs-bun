import type { AllowedOrigins, BunHttpRequest, OriginCheck } from '@nestjs-bun/platform';
import { OriginPolicy } from '@nestjs-bun/platform/internal';

import { CorsRefusalError } from '../../errors/cors-refusal.error.ts';
import { UnsupportedGatewayOptionError } from '../../errors/unsupported-gateway-option.error.ts';
import type { CorsSettings, ReadCors } from '../../types/engine.ts';
import type { IoServerOptions } from '../../types/options.ts';

type Cors = NonNullable<IoServerOptions['cors']>;
type CorsOptions = Exclude<Cors, (...rest: never) => void>;
type CorsHeaders = Exclude<NonNullable<CorsSettings['headers']>, (...rest: never) => void>;
type AnswerCallback = (error: unknown, answer?: unknown) => void;
type Origin = NonNullable<CorsOptions['origin']>;

/** Reads the `cors` option of a gateway. */
export abstract class CorsReader {
  private static readonly anyOrigin = '*';
  private static readonly originHeader = 'origin';
  private static readonly ownHostOnly: CorsSettings = {
    allowed: undefined,
    headers: undefined,
    preflightStatus: undefined,
  };

  /** The settings for one request; those of a function may differ for each. */
  public static compile(cors: unknown): (request: BunHttpRequest) => Promise<ReadCors> | ReadCors {
    if (typeof cors !== 'function') {
      const read = CorsReader.complete(cors);
      const { origin }: { origin?: unknown } = Object(cors);

      // What a function answers for one page must not reach the headers for another
      return CorsReader.isFunction(origin)
        ? (): ReadCors => CorsReader.complete(cors)
        : (): ReadCors => read;
    }

    return async (request) => {
      const given: unknown = await CorsReader.ask((callback): unknown =>
        Reflect.apply(cors, undefined, [request, callback]),
      );

      return CorsReader.complete(CorsReader.readAnswer(given, request));
    };
  }

  private static readAnswer(given: unknown, request: BunHttpRequest): unknown {
    const settings: { origin?: unknown } = Object(given);

    if (!given || !('origin' in settings)) return given;

    const { origin } = settings;

    if (CorsReader.names(origin, request.readHeader(CorsReader.originHeader))) {
      return { ...settings, origin: true };
    }

    // An empty one, as of a client that has sent none, is no mistake here
    const known = Array.isArray(origin) ? origin.filter(Boolean) : origin;

    return { ...settings, origin: known === null || known === '' ? false : known };
  }

  // Many functions give back the origin of the page, which may be "null" or in capitals: that comes
  // from the client, and is no mistake in the settings
  private static names(answer: unknown, origin: string | undefined): boolean {
    return origin !== undefined && [answer].flat().includes(origin);
  }

  private static complete(cors: unknown): ReadCors {
    const { allowed, ...settings } = CorsReader.read(cors);
    const { origin }: { origin?: unknown } = Object(cors);

    // As the "cors" package does: many such functions refuse whoever does not tell its page
    const askUnnamed = CorsReader.isFunction(origin)
      ? (): Promise<unknown> => CorsReader.askOrigin(origin, undefined)
      : null;

    return { ...settings, origins: new OriginPolicy(allowed, askUnnamed) };
  }

  private static read(cors: unknown): CorsSettings {
    if (!cors) return CorsReader.ownHostOnly;

    // `cors: true` stands for the defaults, as in the "cors" package
    return CorsReader.readOptions(typeof cors === 'object' ? cors : {});
  }

  // The answer of a function that calls back; one that fails before it does refuses the client too
  private static ask(call: (callback: AnswerCallback) => unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const callback: AnswerCallback = (error, answer) => {
        if (error) reject(new CorsRefusalError(error, false));
        else resolve(answer);
      };

      Promise.try(call, callback).catch((error: unknown) => {
        reject(new CorsRefusalError(error, true));
      });
    });
  }

  private static readOptions(options: CorsOptions): CorsSettings {
    const { methods, exposedHeaders } = options;
    const allowedHeaders = CorsReader.readAllowedHeaders(options);
    const origin = CorsReader.pickOrigin(options);
    const { credentials, maxAge, optionsSuccessStatus, preflightContinue } = options;

    if (preflightContinue) {
      throw new UnsupportedGatewayOptionError('cors.preflightContinue', 'nothing comes after it');
    }

    if (origin === false) return CorsReader.ownHostOnly;

    const headers: CorsHeaders = {
      // OriginPolicy has decided by then, so the page is named to its browser
      origin: origin === CorsReader.anyOrigin ? origin : true,
      ...(methods === undefined ? {} : { methods }),
      ...(allowedHeaders === undefined ? {} : { allowedHeaders }),
      ...(exposedHeaders === undefined ? {} : { exposedHeaders }),

      // As the "cors" package: the text "false" of an environment must not turn them on
      ...(credentials === true ? { credentials } : {}),
      ...(maxAge === undefined ? {} : { maxAge }),
    };

    return {
      allowed: CorsReader.readOrigin(origin, headers),
      preflightStatus: optionsSuccessStatus,
      headers,
    };
  }

  // The "cors" package still takes the older name, and without either allows every header
  private static readAllowedHeaders({
    allowedHeaders,
    ...others
  }: CorsOptions): CorsOptions['allowedHeaders'] {
    const older: unknown = Reflect.get(others, 'headers');

    if (allowedHeaders || !older) return allowedHeaders;

    // Anything else allows none
    return typeof older === 'string' || Array.isArray(older) ? older : [];
  }

  // Not a default: one that is there but undefined, as of a lookup that found nothing, lets nobody in
  private static pickOrigin(options: CorsOptions): Origin {
    return 'origin' in options ? (options.origin ?? false) : CorsReader.anyOrigin;
  }

  private static readOrigin(origin: Exclude<Origin, false>, headers: CorsHeaders): AllowedOrigins {
    if (typeof origin === 'function') return CorsReader.wrap(origin, headers);
    if (origin === true) return CorsReader.anyOrigin;

    return CorsReader.toOrigins(origin);
  }

  private static toOrigins(origins: unknown): AllowedOrigins {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- OriginPolicy refuses all others
    return origins as AllowedOrigins;
  }

  private static askOrigin(
    check: (...rest: never) => unknown,
    origin: string | undefined,
  ): Promise<unknown> {
    return CorsReader.ask((callback) => Reflect.apply(check, undefined, [origin, callback]));
  }

  private static isFunction(value: unknown): value is (...rest: never) => unknown {
    return typeof value === 'function';
  }

  // It answers a callback, with a boolean or with origins
  private static wrap(check: (...rest: never) => unknown, headers: CorsHeaders): OriginCheck {
    return async (origin, request) => {
      const answer = await CorsReader.askOrigin(check, origin);

      if (!answer || answer === true) return answer === true;
      if (CorsReader.names(answer, origin)) return true;

      // Any page, and none by its name: browsers then keep credentials out of it
      if (answer === CorsReader.anyOrigin) {
        headers.origin = answer;

        return true;
      }

      return new OriginPolicy(CorsReader.toOrigins(answer)).allows(request);
    };
  }
}
