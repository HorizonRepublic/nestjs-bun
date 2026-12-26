import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';
import type { BunListenOptions, ListenTarget, PortTarget } from '../../types/listen.ts';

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
    target: number | string | BunListenOptions | null | undefined,
    host: string | undefined,
  ): ListenTarget {
    if (typeof target === 'object' && target !== null) return ListenAddress.readOptions(target);
    if (ListenAddress.isSocket(target)) return { unix: target };

    return ListenAddress.withHost(ListenAddress.readPort(target), host);
  }

  private static readOptions(options: BunListenOptions): ListenTarget {
    for (const [name, value] of Object.entries(options)) {
      if (value === undefined || Object.hasOwn(ListenAddress.knownOptions, name)) continue;

      throw new UnsupportedFeatureError(`The option "${name}" of listen()`);
    }

    const { port, host, path, reusePort = false, ipv6Only = false } = options;

    // As on Node, a port wins; an empty path would make Bun listen on a port of its own choice
    if (path && port === undefined) return { unix: path };

    return {
      ...ListenAddress.withHost(ListenAddress.readPort(port), host),
      reusePort,
      ipv6Only,
    };
  }

  private static withHost(port: number, hostname: string | undefined): PortTarget {
    return hostname === undefined ? { port } : { port, hostname };
  }

  // Not any text, as on Node: a mistake in PORT would leave a file of that name
  private static isSocket(target: number | string | null | undefined): target is string {
    return (
      typeof target === 'string' && ListenAddress.socketMarks.some((mark) => target.includes(mark))
    );
  }

  // As net.Server does, no port is any free one; "PORT" is often unset
  private static readPort(port: number | string | null | undefined): number {
    const number = Number(port ?? 0);

    // An empty text would be 0, and the server would start on a port nobody knows
    const isBlank = typeof port === 'string' && port.trim() === '';

    if (isBlank || Number.isNaN(number)) {
      throw new UnsupportedFeatureError('listen() without a port number');
    }

    return number;
  }
}
