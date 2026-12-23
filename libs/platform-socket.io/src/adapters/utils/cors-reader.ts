import { OriginPolicy } from '@nestjs-bun/platform';
import type { AllowedOrigins, OriginCheck } from '@nestjs-bun/platform';

import { UnsupportedGatewayOptionError } from '../../errors/unsupported-gateway-option.error.ts';
import type { CorsSettings } from '../../types/engine.ts';
import type { IoServerOptions } from '../../types/options.ts';

type Cors = NonNullable<IoServerOptions['cors']>;
type CorsOptions = Exclude<Cors, (...rest: never) => void>;
type Origin = NonNullable<CorsOptions['origin']>;

/** Reads the `cors` option of a gateway. */
export abstract class CorsReader {
  private static readonly anyOrigin = '*';
  private static readonly ownHostOnly: CorsSettings = {
    allowed: undefined,
    headers: undefined,
    preflightStatus: undefined,
  };

  public static read(cors: unknown): CorsSettings {
    if (!cors) return CorsReader.ownHostOnly;

    if (typeof cors === 'function') {
      throw new UnsupportedGatewayOptionError('cors', 'as a function, use "cors.origin" instead');
    }

    // `cors: true` stands for the defaults, as in the "cors" package
    return CorsReader.readOptions(typeof cors === 'object' ? cors : {});
  }

  private static readOptions(options: CorsOptions): CorsSettings {
    const { origin = CorsReader.anyOrigin, methods, allowedHeaders, exposedHeaders } = options;
    const { credentials, maxAge, optionsSuccessStatus, preflightContinue } = options;

    if (preflightContinue) {
      throw new UnsupportedGatewayOptionError('cors.preflightContinue', 'nothing comes after it');
    }

    if (origin === false) return CorsReader.ownHostOnly;

    return {
      allowed: CorsReader.readOrigin(origin),
      preflightStatus: optionsSuccessStatus,
      headers: {
        // OriginPolicy has decided by then, so the page is named to its browser
        origin: origin === CorsReader.anyOrigin ? origin : true,
        ...(methods === undefined ? {} : { methods }),
        ...(allowedHeaders === undefined ? {} : { allowedHeaders }),
        ...(exposedHeaders === undefined ? {} : { exposedHeaders }),
        ...(credentials === undefined ? {} : { credentials }),
        ...(maxAge === undefined ? {} : { maxAge }),
      },
    };
  }

  private static readOrigin(origin: Exclude<Origin, false>): AllowedOrigins {
    if (typeof origin === 'function') return CorsReader.wrap(origin);
    if (origin === true) return CorsReader.anyOrigin;

    return CorsReader.toOrigins(origin);
  }

  private static toOrigins(origins: unknown): AllowedOrigins {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- OriginPolicy refuses all others
    return origins as AllowedOrigins;
  }

  // It answers a callback, with a boolean or with origins
  private static wrap(check: (...rest: never) => unknown): OriginCheck {
    return async (origin, request) => {
      const answer = await new Promise<unknown>((resolve, reject) => {
        const settle = (error: unknown, allowed?: unknown): void => {
          if (error) reject(new Error('The check of the origin failed', { cause: error }));
          else resolve(allowed);
        };

        // An async one may fail before it calls back
        const outcome: unknown = Reflect.apply(check, undefined, [origin, settle]);

        Promise.resolve(outcome).catch(reject);
      });

      if (!answer || answer === true) return answer === true;

      return new OriginPolicy(CorsReader.toOrigins(answer)).allows(request);
    };
  }
}
