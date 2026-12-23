import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';
import type { BunListenOptions, ListenTarget } from '../../types/listen.ts';

/** Reads the first arguments of `listen()`: a port and a host, a Unix socket, or an object. */
export abstract class ListenAddress {
  private static readonly knownOptions: Readonly<Record<keyof BunListenOptions, true>> = {
    port: true,
    host: true,
    path: true,
    reusePort: true,
    ipv6Only: true,
    backlog: true,
  };

  // The second starts the name of an abstract socket of Linux
  private static readonly socketMarks = ['/', '\0'];

  public static read(
    target: number | string | BunListenOptions | undefined,
    host: string | undefined,
  ): ListenTarget {
    if (typeof target === 'object') return ListenAddress.readOptions(target);
    if (ListenAddress.isSocket(target)) return { unix: target };

    return ListenAddress.withHost(ListenAddress.readPort(target), host);
  }

  private static readOptions(options: BunListenOptions): ListenTarget {
    const unknown = Object.keys(options).find(
      (name) => !Object.hasOwn(ListenAddress.knownOptions, name),
    );

    if (unknown !== undefined) {
      throw new UnsupportedFeatureError(`The option "${unknown}" of listen()`);
    }

    const { port, host, path, reusePort = false, ipv6Only = false } = options;

    if (path !== undefined) return { unix: path };

    return {
      ...ListenAddress.withHost(ListenAddress.readPort(port), host),
      reusePort,
      ipv6Only,
    };
  }

  private static withHost(
    port: number,
    hostname: string | undefined,
  ): { port: number; hostname?: string } {
    return hostname === undefined ? { port } : { port, hostname };
  }

  // Not any text, as on Node: a mistake in PORT would leave a file of that name
  private static isSocket(target: number | string | undefined): target is string {
    return (
      typeof target === 'string' && ListenAddress.socketMarks.some((mark) => target.includes(mark))
    );
  }

  // As net.Server does, no port is any free one; "PORT" is often unset
  private static readPort(port: number | string | undefined): number {
    const number = Number(port ?? 0);

    if (Number.isNaN(number)) throw new UnsupportedFeatureError('listen() without a port number');

    return number;
  }
}
