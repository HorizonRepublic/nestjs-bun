import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from '../../first-steps/app.module.ts';
import { RunningExample } from '../../support/running-example.ts';

const curve = [
  '-newkey',
  'ec',
  '-pkeyopt',
  'ec_paramgen_curve:prime256v1',
  '-noenc',
];
const project = process.cwd();

let folder = '';

const sign = async (name: string): Promise<void> => {
  const files = ['-keyout', `secrets/${name}.key`, '-out', `secrets/${name}.pem`];
  const authority = [
    '-CA',
    'secrets/clients-ca.pem',
    '-CAkey',
    'secrets/clients-ca.key',
  ];

  await Bun.$`openssl req -x509 ${curve} -days 1 -subj /CN=${name} ${authority} ${files}`
    .cwd(folder)
    .quiet();
};

const read = (name: string): Promise<string> =>
  Bun.file(join(folder, 'secrets', name)).text();

// The example reads its certificate from the folder it is started in
const start = async (file: string): Promise<RunningExample> => {
  process.chdir(folder);

  const starting = RunningExample.start(file);

  process.chdir(project);

  return starting;
};

const ask = async (app: RunningExample, tls: Bun.TLSOptions): Promise<Response> =>
  fetch(`https://localhost:${app.port}/cats/Tom`, { tls });

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'https-'));

  const commands = await Bun.file(
    join(import.meta.dirname, 'certificate.sh'),
  ).text();

  await Bun.$`sh -c ${commands}`.cwd(folder).quiet();

  await Bun.$`openssl req -x509 ${curve} -days 1 -subj /CN=ca -keyout secrets/clients-ca.key -out secrets/clients-ca.pem`
    .cwd(folder)
    .quiet();

  await sign('client');
});

afterAll(async () => {
  await rm(folder, { recursive: true });
});

describe('HTTP / HTTPS', () => {
  it('serves HTTPS with the certificate of the command, and no HTTP', async () => {
    await using app = await start('http/https/main.ts');

    const response = await ask(app, { ca: await read('cert.pem') });

    expect(await response.json()).toEqual({ name: 'Tom', breed: 'Maine Coon' });
    await expect(app.fetch('/cats/Tom')).rejects.toMatchObject({
      code: 'ECONNRESET',
    });
  });

  it('gives no connection to a client without a certificate', async () => {
    await using app = await start('http/https/client-certificates.ts');

    const ca = await read('cert.pem');
    const own = { key: await read('client.key'), cert: await read('client.pem') };

    expect((await ask(app, { ca, ...own })).status).toBe(200);
    await expect(ask(app, { ca })).rejects.toBeInstanceOf(Error);
  });

  it.each([
    [{ cert: 'text' }, '"key" of httpsOptions is invalid'],
    [{ pfx: 'text' }, 'The option "pfx" of httpsOptions is not supported'],
  ])('stops the start with %p', async (httpsOptions, message) => {
    const options = { httpsOptions, logger: false, abortOnError: false } as const;

    await expect(
      NestFactory.create(AppModule, new BunAdapter(), options),
    ).rejects.toThrow(message);
  });
});
