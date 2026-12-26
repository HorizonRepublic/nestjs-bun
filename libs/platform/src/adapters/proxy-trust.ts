import { InvalidAdapterOptionError } from '../errors/invalid-adapter-option.error.ts';
import type { ProxyTest, BunTrustProxy } from '../types/options.ts';
import type { RequestApp } from '../types/request.ts';
import { AddressList } from './utils/address-list.ts';

/** Whose `X-Forwarded-*` headers count, from the adapter's "trustProxy" option. */
export class ProxyTrust {
  private static readonly separator = ',';

  // Names proxy-addr gives to these, which Express and Fastify take too
  private static readonly ranges: Readonly<Record<string, readonly string[]>> = {
    linklocal: ['169.254.0.0/16', 'fe80::/10'],
    loopback: ['127.0.0.1/8', '::1/128'],
    uniquelocal: ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'],
  };

  /** What `req.app` gives: express-rate-limit reads this setting there. */
  public readonly app: RequestApp;

  private constructor(
    setting: BunTrustProxy,
    private readonly test: ProxyTest | null,
  ) {
    this.app = Object.freeze({
      get: (name: string): unknown => {
        if (name === 'trust proxy') return setting;

        return name === 'trust proxy fn' ? (test ?? undefined) : undefined;
      },
    });
  }

  public static fromOption(option: BunTrustProxy = false): ProxyTrust {
    return new ProxyTrust(option, ProxyTrust.compile(option, 'BunAdapter'));
  }

  /** For the options of another adapter, which hands them over only once it opens a port. */
  public static assertValid(option: BunTrustProxy = false, owner: string): void {
    ProxyTrust.compile(option, owner);
  }

  private static compile(option: unknown, owner: string): ProxyTest | null {
    if (option === false) return null;
    if (option === true) return () => true;

    if (typeof option === 'function') {
      // The address is gone after the answer
      return (address, hop) => address !== undefined && option(address, hop) === true;
    }

    const entries = typeof option === 'string' ? option.split(ProxyTrust.separator) : option;

    // A number of proxies too: it cannot tell one from a client that sends the header itself
    if (!Array.isArray(entries)) throw ProxyTrust.refuse(option, owner);

    const list = new AddressList();

    for (const entry of entries) {
      const isAdded =
        typeof entry === 'string' &&
        ProxyTrust.expandName(entry.trim()).every((address) => list.add(address));

      if (!isAdded) throw ProxyTrust.refuse(option, owner);
    }

    return (address) => address !== undefined && list.has(address);
  }

  private static expandName(entry: string): readonly string[] {
    return Object.hasOwn(ProxyTrust.ranges, entry) ? (ProxyTrust.ranges[entry] ?? []) : [entry];
  }

  private static refuse(option: unknown, owner: string): InvalidAdapterOptionError {
    return new InvalidAdapterOptionError(
      'trustProxy',
      option,
      'true, false, "loopback", "linklocal", "uniquelocal", addresses, subnets like "10.0.0.0/8", or a function',
      owner,
    );
  }

  /** False without the option: then nothing has to be read for it. */
  public get isOn(): boolean {
    return this.test !== null;
  }

  /** Whether the headers of a request that came from this address count. */
  public isProxy(peer: string | undefined): boolean {
    return this.test?.(peer, 0) ?? false;
  }

  /** The addresses behind the peer, back to the first one that is no trusted proxy. */
  public listForwarded(peer: string | undefined, header: string | undefined): readonly string[] {
    const forwarded: string[] = [];

    if (this.test === null || header === undefined) return forwarded;

    const addresses = header
      .split(ProxyTrust.separator)
      .map((address) => address.trim())
      .filter((address) => address !== '')
      .toReversed();

    let closest = peer;

    for (const [hop, address] of addresses.entries()) {
      if (!this.test(closest, hop)) break;

      forwarded.push(address);
      closest = address;
    }

    return forwarded;
  }

  /** Proxies may join several values; the first is the one closest to the client. */
  public static readFirst(header: string): string {
    const end = header.indexOf(ProxyTrust.separator);

    return (end === -1 ? header : header.slice(0, end)).trim();
  }
}
