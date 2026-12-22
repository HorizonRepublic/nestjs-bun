import { InvalidAdapterOptionError } from '../../errors/invalid-adapter-option.error.ts';
import { ProxyTrust } from '../proxy-trust.ts';

describe('ProxyTrust', () => {
  it.each([
    ['loopback', '127.0.0.1'],
    ['loopback', '127.9.9.9'],
    ['loopback', '::1'],
    ['loopback', '::ffff:127.0.0.1'],
    ['loopback', '::ffff:7f00:1'],
    ['linklocal', '169.254.169.254'],
    ['linklocal', 'febf::1'],
    ['uniquelocal', '10.255.0.1'],
    ['uniquelocal', '172.31.0.1'],
    ['uniquelocal', '192.168.9.9'],
    ['uniquelocal', 'fdff::1'],
    ['uniquelocal', 'fc00::1'],
    ['::ffff:10.0.0.0/104', '10.1.2.3'],
    ['2001:db8::/32', '2001:DB8::7'],
    ['::/1', '2001:db8::7'],
  ])('with %p trusts %s', (option, address) => {
    expect(ProxyTrust.fromOption(option).isProxy(address)).toBe(true);
  });

  it.each([
    ['loopback', '::2'],
    ['loopback', '128.0.0.1'],
    ['linklocal', '169.253.0.1'],
    ['linklocal', 'fec0::1'],
    ['uniquelocal', '172.32.0.1'],
    ['uniquelocal', 'fe00::1'],
    ['::/1', '127.0.0.1'],
    ['::/1', '::ffff:127.0.0.1'],
    ['::ffff:0:0/95', '127.0.0.1'],
    ['::ffff:0:0/95', '::ffff:127.0.0.1'],
    ['2001:db8::/32', '2001:db9::7'],
    ['loopback', '127.1'],
    ['loopback', undefined],
  ])('with %p does not trust %s', (option, address) => {
    expect(ProxyTrust.fromOption(option).isProxy(address)).toBe(false);
  });

  it('asks a function about addresses only, and takes nothing but true for a yes', () => {
    // Given
    const option = jest.fn(() => true);
    const vague = jest.fn().mockResolvedValue(false);

    // Then
    expect(ProxyTrust.fromOption(option).isProxy(undefined)).toBe(false);
    expect(option).not.toHaveBeenCalled();
    expect(ProxyTrust.fromOption(option).isProxy('10.0.0.1')).toBe(true);
    expect(option).toHaveBeenCalledWith('10.0.0.1', 0);
    expect(ProxyTrust.fromOption(vague).isProxy('10.0.0.1')).toBe(false);
  });

  it('trusts a peer without an address, such as a Unix socket, only with true', () => {
    expect(ProxyTrust.fromOption(true).isProxy(undefined)).toBe(true);
  });

  it('gives middleware the setting and the test behind it', () => {
    // Given
    const { app } = ProxyTrust.fromOption('loopback');

    // Then
    expect(app.get('trust proxy')).toBe('loopback');
    expect(app.get('trust proxy fn')).toBeInstanceOf(Function);
    expect(ProxyTrust.fromOption().app.get('trust proxy')).toBe(false);
    expect(ProxyTrust.fromOption().app.get('trust proxy fn')).toBeUndefined();
  });

  it.each(['fe80::1%en0', 'fe80::%en0/10'])('refuses the zone of %s', (option) => {
    expect(() => ProxyTrust.fromOption(option)).toThrow(InvalidAdapterOptionError);
  });
});
