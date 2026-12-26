import { constants } from 'node:crypto';

import { InvalidTlsOptionError } from '../../errors/invalid-tls-option.error.ts';
import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';

/**
 * Turns Nest's `httpsOptions` into those of `Bun.serve`.
 *
 * Why: Bun ignores what it does not know, and without a key it serves plain HTTP.
 */
export abstract class TlsSettings {
  // Bun does what each of these says; the tests check it with real handshakes
  private static readonly passedOn = [
    'key',
    'cert',
    'ca',
    'crl',
    'passphrase',
    'ciphers',
    'minVersion',
    'maxVersion',
    'requestCert',
    'rejectUnauthorized',
    'secureOptions',
  ] as const;

  private static readonly cipherOrder = 'honorCipherOrder';
  private static readonly required = ['key', 'cert'] as const;
  private static readonly switches = ['requestCert', 'rejectUnauthorized', 'honorCipherOrder'];
  private static readonly notEmpty = ['ca', 'crl', 'minVersion', 'maxVersion'] as const;
  private static readonly certificates = ['key', 'cert', 'ca', 'crl'] as const;

  // Bun always offers these for TLS 1.3, whatever "ciphers" says of them
  private static readonly fixedCiphers: ReadonlySet<string> = new Set([
    'TLS_AES_128_GCM_SHA256',
    'TLS_AES_256_GCM_SHA384',
    'TLS_CHACHA20_POLY1305_SHA256',
  ]);

  private static readonly cipherSeparator = /[:;, ]/;
  private static readonly tls13Cipher = /^[!+-]?TLS_(?:AES|CHACHA20)_/;
  private static readonly highestFlags = 0xffff_ffff;

  public static read(given: object): Bun.TLSOptions {
    const options = Object.fromEntries(
      Object.entries(given).filter(
        ([name, value]) => value !== undefined && !TlsSettings.isUnset(name, value),
      ),
    );

    TlsSettings.assertUsable(options);

    const { [TlsSettings.cipherOrder]: ordersCiphers, ...settings } = options;

    // The order of the server is Node's default; Bun would leave the choice to the client
    if (ordersCiphers === false) return settings;

    const flags = Number(settings['secureOptions'] ?? 0);

    return {
      ...settings,

      // Unsigned, as a flag may be the highest bit
      secureOptions: (flags | constants.SSL_OP_CIPHER_SERVER_PREFERENCE) >>> 0,
    };
  }

  private static assertUsable(options: Record<string, unknown>): void {
    const known = new Set<string>([...TlsSettings.passedOn, TlsSettings.cipherOrder]);
    const unknown = Object.keys(options).find((name) => !known.has(name));

    if (unknown !== undefined) {
      throw new UnsupportedFeatureError(`The option "${unknown}" of httpsOptions`);
    }

    for (const name of TlsSettings.required) {
      if (TlsSettings.isEmpty(options[name])) {
        throw new InvalidTlsOptionError(name, 'PEM text or bytes, or a list of them');
      }
    }

    for (const name of TlsSettings.certificates) {
      if ([options[name]].flat().some((item) => TlsSettings.isKeyWithPassphrase(item))) {
        throw new InvalidTlsOptionError(name, 'PEM text or bytes, with "passphrase" next to it');
      }
    }

    TlsSettings.assertValues(options);
  }

  private static assertValues(options: Record<string, unknown>): void {
    for (const name of TlsSettings.switches) {
      if (options[name] !== undefined && typeof options[name] !== 'boolean') {
        throw new InvalidTlsOptionError(name, 'true or false');
      }
    }

    // Bun would not name it, and without "ca" it would trust other authorities
    for (const name of TlsSettings.notEmpty) {
      if (options[name] === '') throw new InvalidTlsOptionError(name, 'a value, or left out');
    }

    const { ciphers, secureOptions } = options;

    if (secureOptions !== undefined && !TlsSettings.isFlags(secureOptions)) {
      throw new InvalidTlsOptionError('secureOptions', 'SSL_OP_* constants joined with "|"');
    }

    if (typeof ciphers === 'string' && TlsSettings.choosesFixed(ciphers)) {
      throw new UnsupportedFeatureError('Choosing the ciphers of TLS 1.3 in httpsOptions');
    }
  }

  // All of them is what Node's own default list says
  private static choosesFixed(ciphers: string): boolean {
    const named = new Set(
      ciphers
        .split(TlsSettings.cipherSeparator)
        .filter((name) => TlsSettings.tls13Cipher.test(name)),
    );

    return named.size > 0 && named.symmetricDifference(TlsSettings.fixedCiphers).size > 0;
  }

  // As by an empty variable of the environment; Bun would refuse all clients of TLS 1.2
  private static isUnset(name: string, value: unknown): boolean {
    return name === 'ciphers' && value === '';
  }

  private static isFlags(value: unknown): boolean {
    return (
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 0 &&
      value <= TlsSettings.highestFlags
    );
  }

  private static isEmpty(value: unknown): boolean {
    return value === undefined || value === null || value === '' || [value].flat().length === 0;
  }

  // { pem, passphrase }, which only Node takes
  private static isKeyWithPassphrase(value: unknown): boolean {
    return typeof value === 'object' && value !== null && 'pem' in value;
  }
}
