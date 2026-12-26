import { join } from 'node:path';

const sources = join(import.meta.dir, '../src');

// In a process of its own, as the test runner takes such an error for its own
const run = (script: string): string[] => {
  const { stdout } = Bun.spawnSync([process.execPath, '-e', script], {
    cwd: import.meta.dir,
    timeout: 10_000,
  });

  return stdout.toString().trim().split('\n').toSorted();
};

describe('A listener for the body that throws', () => {
  it('is told to the process, and leaves the answer to others, as on Node', () => {
    // Given
    const script = `
      import { Module } from '@nestjs/common';
      import { NestFactory } from '@nestjs/core';
      import { BunAdapter } from '${sources}/index.ts';

      class AppModule {}
      Module({})(AppModule);

      const app = await NestFactory.create(AppModule, new BunAdapter(), { logger: false });

      app.use((request, response) => {
        process.on('uncaughtException', ({ message }) => {
          console.log(message);
          setImmediate(() => response.end('answered'));
        });
        request.on('data', () => { throw new RangeError('uncaught'); });
        request.on('end', () => console.log('ended'));
      });
      await app.listen(0, '127.0.0.1');

      const answer = await fetch(await app.getUrl(), { method: 'POST', body: 'part' });

      console.log(await answer.text());
      process.exit();
    `;

    // When / Then
    expect(run(script)).toEqual(['answered', 'uncaught']);
  }, 15_000);

  it.each([
    ['data', 'has begun', "sut.res.write('a');", ''],
    ['data', 'begins later', '', "sut.res.write('a');"],
    ['end', 'has begun', "sut.res.write('a');", ''],
    ['end', 'begins later', '', "sut.res.write('a');"],
  ])(
    'of "%s" does not limit an answer in parts that %s',
    (event, _when, before, after) => {
      // Given
      const script = `
      import { BodyParsers } from '${sources}/body-parser/body-parsers.ts';
      import { TestingRequest } from '${sources}/testing/testing-request.ts';

      const limits = [];
      const parsers = new BodyParsers();
      const web = new Request('http://h/', {
        method: 'POST',
        body: '{}',
        headers: { 'content-type': 'application/json', 'content-length': '2' },
      });
      const sut = TestingRequest.wrap(web, { timeout: (_request, limit) => limits.push(limit) });

      process.on('uncaughtException', () => {
        ${after}
        // Small parts leave a moment later
        setImmediate(() => {
          console.log('limit ' + limits.at(-1));
          process.exit();
        });
      });
      parsers.add('json', {}, false);
      sut.show();
      sut.on('${event}', () => { throw new RangeError('uncaught'); });
      ${before}
      parsers.read(sut);
    `;

      // When / Then
      expect(run(script)).toEqual(['limit 0']);
    },
    15_000,
  );

  it.each([
    ['data', 'with nobody else', 'http', ''],
    ['data', 'with a parser', 'http', 'parsers.read(sut);'],
    ['end', 'with a parser', 'http', 'parsers.read(sut);'],
    ['data', 'with a parser', 'https', 'parsers.read(sut);'],
    ['end', 'with a parser', 'https', 'parsers.read(sut);'],
  ])(
    'of "%s" does not keep the connection for good, %s over %s',
    (event, _with, protocol, read) => {
      // Given
      const script = `
      import { BodyParsers } from '${sources}/body-parser/body-parsers.ts';
      import { TestingRequest } from '${sources}/testing/testing-request.ts';

      const limits = [];
      const parsers = new BodyParsers();
      const web = new Request('http://h/', {
        method: 'POST',
        body: '{}',
        headers: { 'content-type': 'application/json', 'content-length': '2' },
      });
      const sut = TestingRequest.wrap(web, {
        protocol: '${protocol}',
        timeout: (_request, limit) => limits.push(limit),
      });

      process.on('uncaughtException', () => console.log('limit ' + limits.at(-1)));
      sut.show();
      parsers.add('json', {}, false);
      sut.on('${event}', () => { throw new RangeError('uncaught'); });
      ${read}
    `;

      // When / Then
      expect(run(script)).toEqual(['limit 60']);
    },
    15_000,
  );
});
