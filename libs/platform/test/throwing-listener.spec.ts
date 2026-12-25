import { join } from 'node:path';

const adapter = join(import.meta.dir, '../src/index.ts');

/** A process of its own, as the test runner takes such an error for its own. */
const script = `
  import { connect } from 'node:net';
  import { Module } from '@nestjs/common';
  import { NestFactory } from '@nestjs/core';
  import { BunAdapter } from '${adapter}';

  class AppModule {}
  Module({})(AppModule);

  process.on('uncaughtException', ({ message }) => console.log(message));

  const app = await NestFactory.create(AppModule, new BunAdapter(), { logger: false });

  app.use((request) => {
    request.on('data', () => { throw new RangeError('uncaught'); });
    request.on('close', () => console.log('request closed'));
  });
  await app.listen(0, '127.0.0.1');

  const client = connect(app.getHttpServer().address().port, '127.0.0.1');

  client.on('error', () => undefined);
  client.write('POST / HTTP/1.1\\r\\nHost: h\\r\\nContent-Length: 9\\r\\n\\r\\npart');
  client.on('close', () => {
    console.log('client closed');
    process.exit();
  });
`;

describe('A listener for the body that throws', () => {
  it('ends the request and is told to the process, as on Node', () => {
    // When
    const { stdout } = Bun.spawnSync([process.execPath, '-e', script], {
      cwd: import.meta.dir,
      timeout: 10_000,
    });

    // Then
    expect(stdout.toString().trim().split('\n').toSorted()).toEqual([
      'client closed',
      'request closed',
      'uncaught',
    ]);
  }, 15_000);
});
