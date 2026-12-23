import { constants } from 'node:crypto';

import { InvalidTlsOptionError } from '../../errors/invalid-tls-option.error.ts';
import { UnsupportedFeatureError } from '../../errors/unsupported-feature.error.ts';

/**
 * Turns Nest's `httpsOptions` into those of `Bun.serve`.
 *
 * Why: Bun ignores what it does not know, and without a key it serves plain HTTP.
 */
export abstract class TlsSettings {
  // Bun does what each of these says; checked with real handshakes in the tests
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
  private static readonly certificates = ['key', 'cert', 'ca', 'crl'] as const;

  public static read(given: object): Bun.TLSOptions {
    const options = Object.fromEntries(
      Object.entries(given).filter(([, value]) => value !== undefined),
    );

    TlsSettings.assertUsable(options);

    const { [TlsSettings.cipherOrder]: ordersCiphers, ...settings } = options;

    if (ordersCiphers !== true) return settings;

    // Bun has no option of that name
    const secureOptions =
      Number(settings['secureOptions'] ?? 0) | constants.SSL_OP_CIPHER_SERVER_PREFERENCE;

    return { ...settings, secureOptions };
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

    for (const name of TlsSettings.switches) {
      if (options[name] !== undefined && typeof options[name] !== 'boolean') {
        throw new InvalidTlsOptionError(name, 'true or false');
      }
    }
  }

  private static isEmpty(value: unknown): boolean {
    return value === undefined || value === null || value === '' || [value].flat().length === 0;
  }

  // { pem, passphrase }, which only Node takes
  private static isKeyWithPassphrase(value: unknown): boolean {
    return typeof value === 'object' && value !== null && 'pem' in value;
  }
}
