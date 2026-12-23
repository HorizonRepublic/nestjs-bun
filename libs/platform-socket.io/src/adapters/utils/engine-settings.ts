import type { ServerOptions } from '@socket.io/bun-engine';

import { OriginPolicy } from '@nestjs-bun/platform';

import { InvalidIoOptionError } from '../../errors/invalid-io-option.error.ts';
import { UnsupportedGatewayOptionError } from '../../errors/unsupported-gateway-option.error.ts';
import type { TransportName } from '../../types/engine.ts';
import type { IoServerOptions } from '../../types/options.ts';
import { CorsReader } from './cors-reader.ts';

/** The options of a gateway, checked and with their defaults. */
export class EngineSettings {
  private static readonly defaultPath = '/socket.io';

  // The longest delay a timer takes
  private static readonly most = 2 ** 31 - 1;

  private static readonly transportNames: readonly TransportName[] = ['polling', 'websocket'];

  private static readonly known: ReadonlySet<string> = new Set([
    'path',
    'addTrailingSlash',
    'transports',
    'allowUpgrades',
    'allowRequest',
    'cors',
    'pingInterval',
    'pingTimeout',
    'upgradeTimeout',
    'maxHttpBufferSize',

    // For the "socket.io" package itself
    'adapter',
    'parser',
    'connectTimeout',
    'connectionStateRecovery',
    'cleanupEmptyChildNamespaces',
  ]);

  private static readonly hints: Readonly<Record<string, string>> = {
    allowEIO3: 'clients need version 3 or newer',
    cookie: 'it is not needed for sticky sessions of most load balancers',
    serveClient: 'serve the client with your pages',
  };

  public readonly path: string;
  public readonly transports: readonly TransportName[];
  public readonly allowsUpgrades: boolean;
  public readonly allowRequest: IoServerOptions['allowRequest'];
  public readonly origins: OriginPolicy;
  public readonly maxPayload: number;
  public readonly preflightStatus: number | undefined;
  public readonly engine: Partial<ServerOptions>;

  public constructor(options: Partial<IoServerOptions> = {}) {
    EngineSettings.assertKnown(options);

    const { allowed, headers, preflightStatus } = CorsReader.read(options.cors);

    this.path = EngineSettings.readPath(options);
    this.transports = EngineSettings.readTransports(options.transports);
    this.allowsUpgrades = options.allowUpgrades !== false;
    this.allowRequest = options.allowRequest;
    this.origins = new OriginPolicy(allowed);
    this.preflightStatus = preflightStatus;
    this.maxPayload = EngineSettings.check('maxHttpBufferSize', options.maxHttpBufferSize ?? 1e6);

    this.engine = {
      path: this.path,
      pingInterval: EngineSettings.check('pingInterval', options.pingInterval ?? 25_000),
      pingTimeout: EngineSettings.check('pingTimeout', options.pingTimeout ?? 20_000),
      upgradeTimeout: EngineSettings.check('upgradeTimeout', options.upgradeTimeout ?? 10_000),
      maxHttpBufferSize: this.maxPayload,
      ...(headers === undefined ? {} : { cors: headers }),
    };
  }

  // One that does nothing could be the check that keeps strangers out
  private static assertKnown(options: object): void {
    for (const [name, value] of Object.entries(options)) {
      // What is turned off is not missed
      if (value === undefined || value === false || EngineSettings.known.has(name)) continue;

      throw new UnsupportedGatewayOptionError(name, EngineSettings.hints[name] ?? 'remove it');
    }
  }

  private static readPath({ path, addTrailingSlash }: Partial<IoServerOptions>): string {
    const bare = (path ?? EngineSettings.defaultPath).replace(/^\/?/, '/').replace(/\/$/, '');

    return addTrailingSlash === false && bare !== '' ? bare : `${bare}/`;
  }

  private static readTransports(given: readonly unknown[] | undefined): readonly TransportName[] {
    if (given === undefined) return EngineSettings.transportNames;

    const allowed = EngineSettings.transportNames.filter((name) => given.includes(name));

    if (allowed.length !== given.length || allowed.length === 0) {
      throw new InvalidIoOptionError('transports', given, 'a list of "polling" and "websocket"');
    }

    return allowed;
  }

  public static check(option: string, value: unknown): number {
    if (typeof value === 'number' && value > 0 && value <= EngineSettings.most) return value;

    throw new InvalidIoOptionError(option, value, `a number above 0, up to ${EngineSettings.most}`);
  }
}
