import { BlockList, isIP } from 'node:net';

/**
 * Addresses and subnets, in Bun's own BlockList.
 *
 * Why two: a wide IPv6 subnet of a BlockList takes in every IPv4 address too.
 */
export class AddressList {
  private static readonly prefixStart = '/';
  private static readonly zoneStart = '%';
  private static readonly digits = /^\d+$/;
  private static readonly ipv6 = 6;
  private static readonly bits = { ipv4: 32, ipv6: 128 } as const;

  // IPv4 addresses written as IPv6, as a server on "::" sees its IPv4 clients
  private static readonly mappedBits = 96;
  private static readonly mapped = AddressList.createMapped();

  private readonly ipv4 = new BlockList();
  private readonly ipv6 = new BlockList();

  private static createMapped(): BlockList {
    const list = new BlockList();

    list.addSubnet('::ffff:0:0', 96, 'ipv6');

    return list;
  }

  /** Adds "10.0.0.1" or "10.0.0.0/8"; false for anything else. */
  public add(entry: string): boolean {
    // Bun gives no zone for a peer, so "fe80::1%en0" would be trusted on every network
    if (entry.includes(AddressList.zoneStart)) return false;

    const start = entry.lastIndexOf(AddressList.prefixStart);
    const address = start === -1 ? entry : entry.slice(0, start);
    const family = AddressList.findFamily(address);

    if (family === null) return false;

    const bits = AddressList.bits[family];
    const prefix = start === -1 ? bits : AddressList.readPrefix(entry.slice(start + 1));

    if (!(prefix >= 1 && prefix <= bits)) return false;

    const isIpv4 =
      family === 'ipv4' || (prefix >= AddressList.mappedBits && AddressList.isMapped(address));

    (isIpv4 ? this.ipv4 : this.ipv6).addSubnet(address, prefix, family);

    return true;
  }

  public has(address: string): boolean {
    const family = AddressList.findFamily(address);

    if (family === null) return false;
    if (this.ipv4.check(address, family)) return true;

    return family === 'ipv6' && !AddressList.isMapped(address) && this.ipv6.check(address, family);
  }

  // Null for "127.1" and the like too, which some parsers take for an address
  private static findFamily(address: string): 'ipv4' | 'ipv6' | null {
    const version = isIP(address);

    if (version === 0) return null;

    return version === AddressList.ipv6 ? 'ipv6' : 'ipv4';
  }

  private static readPrefix(text: string): number {
    return AddressList.digits.test(text) ? Number(text) : Number.NaN;
  }

  private static isMapped(address: string): boolean {
    return AddressList.mapped.check(address, 'ipv6');
  }
}
