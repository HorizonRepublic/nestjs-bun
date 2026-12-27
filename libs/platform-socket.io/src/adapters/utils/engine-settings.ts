import type { ServerOptions } from '@socket.io/bun-engine';

import type { BunHttpRequest } from '@nestjs-bun/platform';
import { Time } from '@nestjs-bun/platform/internal';

import { InvalidIoOptionError } from '../../errors/invalid-io-option.error.ts';
import { UnsupportedGatewayOptionError } from '../../errors/unsupported-gateway-option.error.ts';
import type {
  EngineCompression,
  EngineCookie,
  ReadCors,
  TransportName,
} from '../../types/engine.ts';
import type { IoServerOptions } from '../../types/options.ts';
import { CorsReader } from './cors-reader.ts';

/** The options of a gateway, checked and with their defaults. */
export class EngineSettings {
  private static readonly defaultPath = '/socket.io';

  // The longest delay a timer takes
  private static readonly most = 2 ** 31 - 1;

  private static readonly defaultPingInterval: number = Time.toMs({ seconds: 25 });
  private static readonly defaultPingTimeout: number = Time.toMs({ seconds: 20 });
  private static readonly defaultUpgradeTimeout: number = Time.toMs({ seconds: 10 });

  private static readonly defaultThreshold = 1024;

  private static readonly transportNames: readonly TransportName[] = ['polling', 'websocket'];

  private static readonly known: ReadonlySet<string> = new Set([
    'path',
    'addTrailingSlash',
    'transports',
    'allowUpgrades',
    'allowRequest',
    'cors',
    'cookie',
    'perMessageDeflate',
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
    serveClient: 'serve the client with your pages',
  };

  public readonly path: string;
  public readonly transports: readonly TransportName[];
  public readonly allowsUpgrades: boolean;
  public readonly allowRequest: IoServerOptions['allowRequest'];
  public readonly maxPayload: number;
  public readonly readCors: (request: BunHttpRequest) => Promise<ReadCors> | ReadCors;
  public readonly cookie: EngineCookie | null;
  public readonly compression: EngineCompression | null;
  public readonly engine: Partial<ServerOptions>;

  public constructor(options: Partial<IoServerOptions> = {}) {
    EngineSettings.assertKnown(options);

    this.path = EngineSettings.readPath(options);
    this.transports = EngineSettings.readTransports(options.transports);
    this.allowsUpgrades = options.allowUpgrades !== false;
    this.allowRequest = options.allowRequest;
    this.readCors = CorsReader.compile(options.cors);
    this.cookie = EngineSettings.readCookie(options.cookie);
    this.compression = EngineSettings.readCompression(options.perMessageDeflate);
    this.maxPayload = EngineSettings.check('maxHttpBufferSize', options.maxHttpBufferSize ?? 1e6);

    this.engine = {
      path: this.path,
      pingInterval: EngineSettings.check(
        'pingInterval',
        options.pingInterval ?? EngineSettings.defaultPingInterval,
      ),
      pingTimeout: EngineSettings.check(
        'pingTimeout',
        options.pingTimeout ?? EngineSettings.defaultPingTimeout,
      ),
      upgradeTimeout: EngineSettings.check(
        'upgradeTimeout',
        options.upgradeTimeout ?? EngineSettings.defaultUpgradeTimeout,
      ),
      maxHttpBufferSize: this.maxPayload,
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
    // An empty one, as of a configuration, would take the requests of the application
    const given = [path, EngineSettings.defaultPath].find(Boolean) ?? '';
    const bare = given.replace(/^\/?/, '/').replace(/\/$/, '');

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

  // engine.io takes every object, and names what is missing
  private static readCookie(given: unknown): EngineCookie | null {
    if (!given) return null;

    const { name = 'io', ...options } =
      given === true ? {} : EngineSettings.toObject('cookie', given);

    if (typeof name !== 'string') throw new InvalidIoOptionError('cookie.name', name, 'a text');

    // In seconds there, as in the "cookie" package
    const { maxAge, ...rest } = options;
    const lifetime = typeof maxAge === 'number' ? { maxAge: maxAge * Time.second } : {};

    return { name, options: { path: '/', httpOnly: true, sameSite: 'lax', ...rest, ...lifetime } };
  }

  private static readCompression(given: unknown): EngineCompression | null {
    if (!given) return null;

    const { threshold = EngineSettings.defaultThreshold, ...others } =
      given === true ? {} : EngineSettings.toObject('perMessageDeflate', given);

    const [unknown] = Object.keys(others);

    if (unknown !== undefined) {
      throw new UnsupportedGatewayOptionError(
        `perMessageDeflate.${unknown}`,
        'Bun chooses it for the whole server',
      );
    }

    return { threshold: threshold === 0 ? 0 : EngineSettings.check('threshold', threshold) };
  }

  private static toObject(option: string, given: unknown): Record<string, unknown> {
    if (typeof given === 'object' && given !== null) return { ...given };

    throw new InvalidIoOptionError(option, given, 'an object with its options');
  }

  /** Milliseconds; zero switches off what waits so long. */
  public static checkTime(option: string, value: unknown): number {
    if (typeof value === 'number' && (value === 0 || value >= Time.second)) return value;

    throw new InvalidIoOptionError(option, value, 'milliseconds from 1000, or 0 to switch it off');
  }

  /** NaN, as of an unset variable, means the default, as with IoAdapter; a text that is no number does not. */
  public static assertCount(option: string, value: unknown, lowest: number): void {
    if (value === undefined || value === null || Number.isNaN(value) || Number(value) >= lowest) {
      return;
    }

    throw new InvalidIoOptionError(option, value, `a number from ${lowest}, or Infinity`);
  }

  public static check(option: string, value: unknown): number {
    if (typeof value === 'number' && value > 0 && value <= EngineSettings.most) return value;

    throw new InvalidIoOptionError(option, value, `a number above 0, up to ${EngineSettings.most}`);
  }
}
