import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A key and its certificate, in PEM. */
interface KeyPair {
  readonly key: string;
  readonly cert: string;
}

/** Certificates for localhost, made anew for each run so that no key is kept in the repository. */
export class TestCertificates {
  public static readonly passphrase = 'secret';

  private constructor(
    public readonly ca: string,
    public readonly server: KeyPair,
    public readonly client: KeyPair,

    /** Signed by nobody else. */
    public readonly stranger: KeyPair,

    /** The key of the server, encrypted with the passphrase. */
    public readonly encryptedKey: string,

    /** Revokes the certificate of the client. */
    public readonly crl: string,
  ) {}

  public static async create(): Promise<TestCertificates> {
    const folder = await mkdtemp(join(tmpdir(), 'certificates-'));
    const read = (name: string): Promise<string> => Bun.file(join(folder, name)).text();

    const readPair = async (name: string): Promise<KeyPair> => ({
      key: await read(`${name}.key`),
      cert: await read(`${name}.pem`),
    });

    try {
      await Bun.write(join(folder, 'names'), 'subjectAltName=DNS:localhost,IP:127.0.0.1');

      await Promise.all(
        ['ca', 'stranger'].map((name) =>
          Bun.$`openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=${name} -keyout ${name}.key -out ${name}.pem`
            .cwd(folder)
            .quiet(),
        ),
      );

      await TestCertificates.sign(folder, 'server', 1);
      await TestCertificates.sign(folder, 'client', 2);

      await Bun.$`openssl rsa -aes256 -in server.key -out encrypted.key -passout pass:${TestCertificates.passphrase}`
        .cwd(folder)
        .quiet();

      await TestCertificates.revoke(folder, 'client');

      return new TestCertificates(
        await read('ca.pem'),
        await readPair('server'),
        await readPair('client'),
        await readPair('stranger'),
        await read('encrypted.key'),
        await read('crl.pem'),
      );
    } finally {
      await rm(folder, { recursive: true });
    }
  }

  private static async sign(folder: string, name: string, serial: number): Promise<void> {
    await Bun.$`openssl req -newkey rsa:2048 -nodes -subj /CN=${name} -keyout ${name}.key -out ${name}.csr`
      .cwd(folder)
      .quiet();

    await Bun.$`openssl x509 -req -in ${name}.csr -CA ca.pem -CAkey ca.key -set_serial ${serial} -days 2 -extfile names -out ${name}.pem`
      .cwd(folder)
      .quiet();
  }

  private static async revoke(folder: string, name: string): Promise<void> {
    const settings = [
      '[ca]',
      'default_ca = test',
      '[test]',
      'database = index',
      'crlnumber = number',
      'default_md = sha256',
      'default_crl_days = 2',
    ];

    await Bun.write(join(folder, 'settings'), `${settings.join('\n')}\n`);
    await Bun.write(join(folder, 'index'), '');
    await Bun.write(join(folder, 'number'), '01\n');

    const ca = ['ca', '-config', 'settings', '-cert', 'ca.pem', '-keyfile', 'ca.key'];

    await Bun.$`openssl ${ca} -revoke ${name}.pem`.cwd(folder).quiet();
    await Bun.$`openssl ${ca} -gencrl -out crl.pem`.cwd(folder).quiet();
  }
}
