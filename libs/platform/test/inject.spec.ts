import { createReadStream } from 'node:fs';
import { mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Stream } from 'node:stream';

import type { ArgumentsHost, INestApplication } from '@nestjs/common';
import {
  All,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Module,
  Param,
  Post,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { NodeAdapter } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';

import { InjectFailedError } from '../src/errors/inject-failed.error.ts';
import type {
  BunHttpRequest,
  BunHttpResponse,
  InjectOptions,
  NestBunApplication,
} from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';

const partSize = 70_000;

const failAfterFirstPart = function* failAfterFirstPart(): Generator<string> {
  yield 'first';

  throw new TypeError('disk gone');
};

@Controller()
class InjectController {
  @All('seen/:id')
  @HttpCode(200)
  public show(@Req() request: BunHttpRequest, @Body() body: unknown): object {
    const { method, url, params, headers, hostname, ip, protocol } = request;

    return {
      method,
      url,
      params,
      hostname,
      ip,
      protocol,
      body: body ?? null,
      token: headers['x-token'] ?? null,
      cookie: headers['cookie'] ?? null,
      host: headers['host'],
      type: headers['content-type'] ?? null,
    };
  }

  @Get('text')
  public text(): string {
    return 'plain text';
  }

  @Get('empty')
  @HttpCode(204)
  public empty(): void {
    // Nothing to send
  }

  @Get('cookies')
  public cookies(@Res() response: BunHttpResponse): void {
    response.cookie('sid', 'a b', { httpOnly: true, path: '/', maxAge: 1000, sameSite: 'lax' });
    response.cookie('theme', 'dark');

    response.append(
      'Set-Cookie',
      'odd=a%3Db; Secure; Priority=High; Partitioned; Domain=cats.example',
    );

    response.send('ok');
  }

  @Get('odd-cookie')
  public oddCookie(@Res() response: BunHttpResponse): void {
    response.append('Set-Cookie', 'odd=%E0%A4; __proto__; constructor=1').send('ok');
  }

  @Get('reused')
  public async reuse(@Res() response: BunHttpResponse): Promise<void> {
    const buffer = Buffer.alloc(partSize);

    for (const letter of ['a', 'b', 'c']) {
      buffer.fill(letter);

      // oxlint-disable-next-line no-await-in-loop -- only then the buffer is free again
      await new Promise<unknown>((resolve) => {
        response.write(buffer, resolve);
      });
    }

    buffer.fill('x');
    response.end();
  }

  @Get('broken')
  @Header('Content-Type', 'text/plain')
  public broken(): StreamableFile {
    return new StreamableFile(Readable.from(failAfterFirstPart())).setErrorLogger(() => undefined);
  }

  @Post('upload')
  public async upload(@Req() request: BunHttpRequest): Promise<object> {
    const parts: Buffer[] = [];

    for await (const part of request) parts.push(Buffer.from(part));

    return { type: request.headers['content-type'], text: Buffer.concat(parts).toString() };
  }
}

@Module({ controllers: [InjectController] })
class InjectModule {}

type NodeInjectOptions = Exclude<Parameters<NestNodeApplication['inject']>[0], string | undefined>;

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the same options under another type
const asNodeOptions = (options: InjectOptions): NodeInjectOptions => options as NodeInjectOptions;

const createApp = async <App extends INestApplication>(
  adapter: BunAdapter | NodeAdapter,
): Promise<App> => {
  const moduleRef = await Test.createTestingModule({ imports: [InjectModule] }).compile();
  const app = moduleRef.createNestApplication<App>(adapter, { logger: false });

  await app.init();

  return app;
};

const takeApart = async (app: NestBunApplication | NestNodeApplication): Promise<unknown[]> => {
  const answer = await app.inject('/seen/1');
  const { json, payload } = answer;
  const { body, cookies } = { ...(await app.inject('/cookies')) };

  return [json(), JSON.parse(payload), body, cookies.length];
};

// As the "form-data" package: no Readable, and it may be over before pipe() returns
class EarlyForm extends Stream {
  public constructor(private readonly failure?: Error) {
    super();
  }

  public override pipe<T extends NodeJS.WritableStream>(target: T): T {
    super.pipe(target);
    this.emit('data', 'whole');

    if (this.failure === undefined) this.emit('end');
    else this.emit('error', this.failure);

    return target;
  }
}

describe('app.inject()', () => {
  let sut: NestBunApplication;
  let node: NestNodeApplication;

  beforeAll(async () => {
    sut = await createApp<NestBunApplication>(new BunAdapter());
    node = await createApp<NestNodeApplication>(new NodeAdapter());
  });

  afterAll(async () => {
    await sut.close();
    await node.close();
  });

  const sameAsNode: Record<string, InjectOptions> = {
    'a plain path': { url: '/seen/1' },
    'an encoded path': { url: '/seen/a%20b%2Fc?x=1' },
    'a path of dot segments': { url: '/seen/../text' },
    'an empty segment': { url: '/seen//1' },
    'an empty payload next to a body': {
      method: 'POST',
      url: '/seen/1',
      payload: '',
      body: { a: 1 },
    },
    'an empty payload': {
      method: 'POST',
      url: '/seen/1',
      headers: { 'content-type': 'application/json' },
      payload: '',
    },
    'a path that cannot be decoded': { url: '/seen/%E0%A4' },
    'a path with no route': { url: '/nowhere' },
    'the path option': { path: '/seen/1' },
    'a full URL': { url: 'https://cats.example:8443/seen/1' },
    'a URL in parts': { url: { pathname: '/seen/1', query: { a: '1' } } },
    'a URL in parts with a search': { url: { pathname: '/seen/1', search: '?a=1' } },
    'a full URL without a port': { url: 'https://cats.example/seen/1' },
    'a URL with a fragment': { url: '/seen/1?a=1#top' },
    'a query with a name of the URL': { url: '/seen/1?a=1&b=2', query: { a: '9' } },
    'a query as text next to one of the URL': { url: '/seen/1?a=1', query: 'b=2' },
    'an empty list in the query': { url: '/seen/1?a=1', query: { a: [] } },
    'an authority': { url: '/seen/1', authority: 'cats.example' },
    'a Host header': { url: '/seen/1', headers: { Host: 'dogs.example:81' } },
    'a client address': { url: '/seen/1', remoteAddress: '10.1.2.3' },
    'a query as text': { url: '/seen/1', query: 'a=1&b=2' },
    'a query as an object': { url: '/seen/1?z=0', query: { a: 'x y', b: ['1', '2'] } },
    'a header twice': { url: '/seen/1', headers: { 'x-token': ['a', 'b'] } },
    'cookies by name': { url: '/seen/1', cookies: { sid: 'a b', theme: 'dark' } },
    'cookies of another path': {
      url: '/seen/1',
      cookies: [
        { name: 'a', value: '1', path: '/seen' },
        { name: 'b', value: '2', path: '/other' },
      ],
    },
    'cookies next to a header': { url: '/seen/1', headers: { cookie: 'a=1' }, cookies: { b: '2' } },
    'a JSON body': { method: 'POST', url: '/seen/1', payload: { name: 'Tom' } },
    'a list as a body': { method: 'post', url: '/seen/1', body: [1, 2] },
    'a form': {
      method: 'POST',
      url: '/seen/1',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'name=Tom&age=3',
    },
    bytes: { method: 'PUT', url: '/seen/1', payload: Buffer.from('raw') },
    text: { url: '/text' },
    HEAD: { method: 'HEAD', url: '/text' },
    'no content': { url: '/empty' },
    'set cookies': { url: '/cookies' },
  };

  it('sends a form that is over within its pipe()', async () => {
    // Given
    const payload: unknown = new EarlyForm();

    // When
    const response = await sut.inject({ method: 'POST', url: '/upload', payload });

    // Then
    expect(response.json()).toMatchObject({ text: 'whole' });
  });

  it.each([false, true])(
    'fails when a foreign stream closes before its end, before the call: %p',
    async (isEarly) => {
      // Given: as one of the "readable-stream" package that was destroyed
      const source = new Stream();
      const payload: unknown = source;

      if (isEarly) Object.assign(source, { destroyed: true });
      else setTimeout(() => source.emit('close'), 5);

      // Then
      await expect(
        Promise.resolve(sut.inject({ method: 'POST', url: '/upload', payload })),
      ).rejects.toMatchObject({ name: 'InjectFailedError' });
    },
  );

  it('sends no body for a foreign stream that was read to its end before', async () => {
    // Given: as one of the "readable-stream" package, which then ends the other side a tick later
    const source = Object.assign(new Stream(), {
      destroyed: true,
      pipe: (bytes: NodeJS.WritableStream): void => {
        process.nextTick(() => bytes.end());
      },
    });

    const payload: unknown = source;

    // When
    const response = await sut.inject({ method: 'POST', url: '/upload', payload });

    // Then
    expect(response.statusCode).toBeLessThan(300);
  });

  it('fails with the error of a form', async () => {
    // Given
    const payload: unknown = new EarlyForm(new TypeError('no file'));

    // Then
    await expect(
      Promise.resolve(sut.inject({ method: 'POST', url: '/upload', payload })),
    ).rejects.toThrow('no file');
  });

  it.each(Object.keys(sameAsNode))('answers %s as NodeAdapter does', async (name) => {
    // Given
    const options = sameAsNode[name] ?? {};

    // When
    const expected = await node.inject(asNodeOptions(options));
    const actual = await sut.inject(options);

    // Then
    const pick = (response: typeof expected | typeof actual): object => ({
      statusCode: response.statusCode,
      statusMessage: response.statusMessage,
      type: response.headers['content-type'],
      length: response.headers['content-length'],
      body: response.body,
      payload: response.payload,
      cookies: response.cookies.map((cookie) => ({ ...cookie, expires: undefined })),
    });

    expect(pick(actual)).toEqual(pick(expected));
  });

  it('takes a URL object with its query', async () => {
    // When
    const response = await sut.inject({ url: new URL('https://cats.example/seen/1?a=1') });

    // Then
    expect(response.json()).toMatchObject({ url: '/seen/1?a=1', hostname: 'cats.example' });
  });

  it('sends a stream as the body', async () => {
    // When
    const response = await sut.inject({
      method: 'POST',
      url: '/upload',
      payload: Readable.from(['one ', 'two']),
    });

    // Then
    expect(response.json()).toMatchObject({ text: 'one two' });
  });

  it('sends a FormData with its boundary', async () => {
    // Given
    const form = new FormData();

    form.set('name', 'Tom');

    // When
    const response = await sut.inject({
      method: 'POST',
      url: '/upload',
      headers: { 'content-type': 'multipart/form-data' },
      payload: form,
    });

    // Then
    const { type, text } = response.json<{ type: string; text: string }>();
    const [, boundary = 'none'] = type.split('boundary=');

    expect(text).toContain(boundary.replaceAll('"', ''));
  });

  it('gives the body as bytes and as a stream', async () => {
    // When
    const response = await sut.inject('/text');

    // Then
    expect(response.rawPayload).toEqual(Buffer.from('plain text'));
    expect(Buffer.concat(await response.stream().toArray()).toString()).toBe('plain text');
  });

  it('answers invalid JSON with 400', async () => {
    // When
    const response = await sut.inject({
      method: 'POST',
      url: '/seen/1',
      headers: { 'content-type': 'application/json' },
      payload: '{"name":',
    });

    // Then
    expect(response.statusCode).toBe(400);
  });

  it('keeps the parts of a writer that fills its buffer again', async () => {
    // When
    const { body } = await sut.inject('/reused');

    // Then
    expect(body).toBe(['a', 'b', 'c'].map((letter) => letter.repeat(partSize)).join(''));
  });

  it('rejects when the body fails on its way', async () => {
    // When
    const failure: unknown = await sut.inject('/broken').catch((error: unknown) => error);

    // Then
    expect(failure).toBeInstanceOf(InjectFailedError);
  });

  it('sends one request however often the chain is awaited', async () => {
    // Given
    const chain = sut.inject('/text');

    // When
    const [first, second] = await Promise.all([chain, chain.end()]);

    // Then
    expect(second).toBe(first);
  });

  it('refuses to change a request that was sent', async () => {
    // Given
    const chain = sut.inject('/text');

    await chain;

    // Then
    expect(() => chain.post('/seen/1')).toThrow('already been sent');
  });

  it.each(['get', 'post', 'put', 'patch', 'delete', 'options'] as const)(
    'builds a %s request call by call',
    async (method) => {
      // When
      const chain = sut.inject();

      const response = await chain[method]('/seen/1')
        .query({ x: 1 })
        .headers({ 'x-token': 'abc' })
        .cookies({ sid: '7' })
        .body({ name: 'Tom' });

      // Then
      expect(response.json()).toMatchObject({
        method: method.toUpperCase(),
        url: '/seen/1?x=1',
        token: 'abc',
        cookie: 'sid=7',
        body: method === 'get' ? null : { name: 'Tom' },
      });
    },
  );

  it('answers head() without a body', async () => {
    // When
    const response = await sut.inject().head('/text');

    // Then
    expect(response.body).toBe('');
    expect(response.headers['content-length']).toBe('10');
  });

  it('settles like any promise', async () => {
    // Given
    const calls: string[] = [];

    // When
    await sut.inject('/broken').catch(() => calls.push('catch'));
    await sut.inject('/text').finally(() => calls.push('finally'));

    // Then
    expect(calls).toEqual(['catch', 'finally']);
  });

  it('waits for end() with autoStart: false', async () => {
    // Given
    const chain = sut.inject({ autoStart: false });

    await Bun.sleep(1);

    // When
    const response = await chain.get('/text').end();

    // Then
    expect(response.body).toBe('plain text');
  });

  it.each<[string, ArrayBuffer | ArrayBufferView]>([
    ['an ArrayBuffer', new TextEncoder().encode('bytes').buffer],
    ['a part of a buffer', new DataView(new TextEncoder().encode('[bytes]').buffer, 1, 5)],
  ])('sends %s as bytes', async (_kind, payload) => {
    // When
    const response = await sut.inject({ method: 'POST', url: '/upload', payload });

    // Then
    expect(response.json()).toMatchObject({ text: 'bytes' });
  });

  it('sends an object with a "pipe" that is no stream as JSON', async () => {
    // When
    const response = await sut.inject({
      method: 'POST',
      url: '/seen/1',
      payload: { pipe: 'tube' },
    });

    // Then
    expect(response.json()).toMatchObject({ body: { pipe: 'tube' } });
  });

  it('leaves the stream alone that a GET cannot send', async () => {
    // Given
    const payload = Readable.from(['x']);

    // When
    await sut.inject({ url: '/text', payload });

    // Then
    expect(payload.readableFlowing).toBeNull();
  });

  it('ends no process when a request fails before anybody awaits it', async () => {
    // Given
    const unhandled = jest.fn();

    process.on('unhandledRejection', unhandled);

    // When
    const chain = sut.inject('/broken');

    await Bun.sleep(20);

    const failure: unknown = await chain.catch((error: unknown) => error);

    process.off('unhandledRejection', unhandled);

    // Then
    expect(failure).toBeInstanceOf(InjectFailedError);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('sends what an object held when it was given', async () => {
    // Given
    const options = { url: '/seen/1' };
    const first = sut.inject(options);

    options.url = '/seen/2';

    // When
    const response = await first;

    // Then
    expect(response.json()).toMatchObject({ params: { id: '1' } });
  });

  it('gives a cookie that cannot be decoded as it is', async () => {
    // When
    const { cookies } = await sut.inject('/odd-cookie');

    // Then
    expect(cookies).toEqual([{ name: 'odd', value: '%E0%A4' }]);
  });

  it('refuses an option it does not know', () => {
    // Given
    const options = { url: '/text', simulate: { close: true } };

    // Then
    expect(() => sut.inject(options)).toThrow('The inject() option "simulate"');
  });

  it('gives each request its own file, also one that is deleted once it is sent', async () => {
    // Given
    const folder = await mkdtemp(join(tmpdir(), 'inject-'));
    const names = Array.from({ length: 60 }, (_item, index) => `file-${index}`);

    await Promise.all(names.map((name) => writeFile(join(folder, name), `${name};`.repeat(5000))));

    @Controller()
    class FilesController {
      @Get('stream/:name')
      public stream(@Param('name') name: string): StreamableFile {
        return new StreamableFile(createReadStream(join(folder, name)));
      }

      @Get('sent/:name')
      public send(@Param('name') name: string, @Res() response: BunHttpResponse): void {
        response.sendFile(join(folder, name), () => unlink(join(folder, name)));
      }
    }

    @Module({ controllers: [FilesController] })
    class FilesModule {}

    const served = await NestFactory.create<NestBunApplication>(FilesModule, new BunAdapter(), {
      logger: false,
    });

    await served.init();

    // When
    const read = async (path: string): Promise<string[]> =>
      Promise.all(names.map(async (name) => (await served.inject(`/${path}/${name}`)).body));

    const [streamed, sent] = [await read('stream'), await read('sent')];

    // Then
    const expected = names.map((name) => `${name};`.repeat(5000));

    expect(streamed).toEqual(expected);
    expect(sent).toEqual(expected);
    await served.close();
    await rm(folder, { recursive: true });
  });

  it.each(['3', '30'])('refuses a payload of another size than its header: %s', async (length) => {
    // Given
    const options = {
      method: 'POST' as const,
      url: '/upload',
      headers: { 'content-type': 'application/json', 'content-length': length },
      payload: '{"a":1}',
    };

    // When
    const answers = await Promise.all([sut.inject(options), node.inject(options)]);

    // Then
    expect(answers.map(({ statusCode, body }) => [statusCode, body])).toEqual([
      [400, expect.stringContaining('request size did not match content length')],
      [400, expect.stringContaining('request size did not match content length')],
    ]);
  });

  it('refuses such a payload also when middleware listens to it', async () => {
    // Given
    const app = await NestFactory.create<NestBunApplication>(InjectModule, new BunAdapter(), {
      logger: false,
    });

    app.use((request: BunHttpRequest, _response: unknown, next: () => void) => {
      request.on('data', () => undefined);
      next();
    });

    await app.init();

    // When
    const { statusCode } = await app.inject({
      method: 'POST',
      url: '/upload',
      headers: { 'content-type': 'application/json', 'content-length': '30' },
      payload: '{"a":1}',
    });

    // Then
    expect(statusCode).toBe(400);
    await app.close();
  });

  it.each(['text/plain', 'application/json'])(
    'counts the bytes of %s that come, not those of the header',
    async (type) => {
      // Given
      const app = await NestFactory.create<NestBunApplication>(InjectModule, new BunAdapter(), {
        logger: false,
      });

      app.useBodyParser('text');
      await app.init();

      // When
      const answer = await app.inject({
        method: 'POST',
        url: '/upload',
        headers: { 'content-type': type, 'content-length': '3' },
        payload: `"${'x'.repeat(300_000)}"`,
      });

      // Then
      expect(answer.statusCode).toBe(413);
      await app.close();
    },
  );

  it('tells of a URL that cannot be read before it looks at the body', async () => {
    // When
    const answer = await sut.inject({
      method: 'POST',
      url: '/%zz',
      headers: { 'content-type': 'application/json' },
      payload: '{',
    });

    // Then
    expect(answer.json()).toMatchObject({
      statusCode: 400,
      message: 'URI error',
    });
  });

  it('gives an answer whose parts can be taken out and copied, as on Node', async () => {
    // When
    const actual = await takeApart(sut);

    // Then
    expect(actual).toEqual(await takeApart(node));
  });

  it.each(['application/json', 'text/plain'])(
    'rejects with the error of a payload of %s that fails',
    async (type) => {
      // When
      const answer = sut.inject({
        method: 'POST',
        url: '/upload',
        headers: { 'content-type': type },
        payload: createReadStream('/none/of/this'),
      });

      // Then
      await expect(answer).rejects.toMatchObject({ code: 'ENOENT' });
    },
  );

  it.each(['application/json', 'text/plain'])(
    'rejects with the error of a payload of %s that the test has aborted',
    async (type) => {
      // Given: it fails before the request goes out, when nobody else listens yet
      const payload = createReadStream(import.meta.path, { signal: AbortSignal.abort() });

      payload.on('error', () => undefined);

      // When
      const answer = sut.inject({
        method: 'POST',
        url: '/upload',
        headers: { 'content-type': type },
        payload,
      });

      // Then
      await expect(answer).rejects.toMatchObject({ name: 'AbortError' });
    },
  );

  it('answers a GET whose payload fails', async () => {
    // Given
    const payload = createReadStream('/none/of/this');
    const isClosed = Promise.withResolvers<void>();

    payload.once('close', isClosed.resolve);

    // When
    const answer = await sut.inject({ url: '/text', payload });

    await isClosed.promise;

    // Then
    expect(answer.body).toBe('plain text');
  });

  it('asks with TRACE', async () => {
    // Given
    const app = await createApp<NestBunApplication>(new BunAdapter());

    app.use('/method', (request: BunHttpRequest, response: BunHttpResponse) => {
      response.end(request.method);
    });

    // When
    const answer = await app.inject().trace('/method');

    // Then
    expect(answer.body).toBe('TRACE');
    await app.close();
  });

  it('gives the refusal of a large stream also when a filter takes its time', async () => {
    // Given
    const app = await NestFactory.create<NestBunApplication>(InjectModule, new BunAdapter(), {
      logger: false,
    });

    app.useGlobalFilters({
      catch: async (error: { getStatus?(): number }, host: ArgumentsHost): Promise<void> => {
        await Bun.sleep(20);

        host
          .switchToHttp()
          .getResponse<BunHttpResponse>()
          .status(error.getStatus?.() ?? 500)
          .end('from the filter');
      },
    });

    await app.init();

    // When
    const answer = await app.inject({
      method: 'POST',
      url: '/upload',
      headers: { 'content-type': 'application/json' },
      payload: Readable.from(Array.from({ length: 64 }, () => Buffer.alloc(partSize, 'x'))),
    });

    // Then
    expect([answer.statusCode, answer.body]).toEqual([413, 'from the filter']);
    await app.close();
  });

  it('answers requests at the same time without mixing them up', async () => {
    // When
    const responses = await Promise.all(
      Array.from({ length: 200 }, (_item, index) =>
        sut.inject({
          method: 'POST',
          url: `/seen/${index}`,
          headers: { 'x-token': String(index) },
          payload: { index },
        }),
      ),
    );

    // Then
    for (const [index, response] of responses.entries()) {
      expect(response.json()).toMatchObject({
        params: { id: String(index) },
        token: String(index),
        body: { index },
      });
    }
  });
});
