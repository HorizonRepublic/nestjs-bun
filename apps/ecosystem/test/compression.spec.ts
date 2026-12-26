import { Readable } from 'node:stream';

import { Controller, Get, Module, Res, Sse, StreamableFile, UseGuards } from '@nestjs/common';
import type { CanActivate, ExecutionContext, INestApplication, MessageEvent } from '@nestjs/common';

import compression from 'compression';
import type { Observable } from 'rxjs';
import { from } from 'rxjs';

import { TestApp } from './testing/test-app.ts';

interface JsonResponse {
  status(code: number): JsonResponse;
  json(body: object): unknown;
  write(part: string): unknown;
  send(body?: Readable): unknown;
  setHeader(name: string, value: string): unknown;
  end(body: string): unknown;
}

interface FlushableResponse {
  setHeader(name: string, value: string): unknown;
  write(chunk: string): unknown;
  flush(): void;
  end(chunk: string): unknown;
}

const text = 'some text '.repeat(500);
const refused = jest.fn();

// Ends the answer only when the test has read the first part
let finish = Promise.withResolvers<void>();

// Answers by itself, and still lets the request go on
class AnsweringGuard implements CanActivate {
  public canActivate(context: ExecutionContext): boolean {
    context.switchToHttp().getResponse<JsonResponse>().status(403).json({ text });

    return true;
  }
}

@Controller()
class TextController {
  @Get('refused')
  @UseGuards(AnsweringGuard)
  public refuse(@Res() _response: JsonResponse): void {
    // The guard has answered
  }

  @Get('ended')
  public end(@Res() response: JsonResponse): void {
    response.setHeader('content-type', 'application/json');
    response.status(403).end(JSON.stringify({ text }));

    try {
      response.status(200).json({ second: true });
    } catch (error) {
      refused(error);
    }
  }

  @Get('parts')
  public async write(@Res() response: JsonResponse): Promise<void> {
    response.setHeader('content-type', 'text/csv');
    response.write(text);
    await Bun.sleep(1);
    response.send();
  }

  @Get('continued')
  public async goOn(@Res() response: JsonResponse): Promise<void> {
    response.setHeader('content-type', 'text/csv');
    response.write(text);
    await Bun.sleep(1);
    response.send(Readable.from([text]));
  }

  @Get('changed')
  public change(@Res() response: JsonResponse): void {
    response.status(202).json({ text });
    response.status(204);
  }

  @Get('text')
  public text(): string {
    return text;
  }

  @Get('json')
  public json(): object {
    return { text };
  }

  @Get('short')
  public short(): string {
    return 'short';
  }

  @Get('image')
  public image(): StreamableFile {
    return new StreamableFile(Buffer.from(text), { type: 'image/png' });
  }

  @Get('stream')
  public async *stream(): AsyncGenerator<string> {
    yield text;
    await Bun.sleep(1);
    yield text;
  }

  @Sse('events')
  public events(): Observable<MessageEvent> {
    return from([{ data: text }, { data: 'last' }]);
  }

  @Get('flushed')
  public async flushed(@Res() response: FlushableResponse): Promise<void> {
    response.setHeader('content-type', 'text/plain');
    response.write('first');
    response.flush();
    await finish.promise;
    response.end('last');
  }
}

@Module({ controllers: [TextController] })
class TextModule {}

describe.each(TestApp.adapters)('compression on %s', (_name, createAdapter) => {
  let app: INestApplication;
  let origin: string;

  const ask = (path: string, init: RequestInit = {}): Promise<Response> =>
    fetch(origin + path, { headers: { 'accept-encoding': 'gzip' }, ...init });

  beforeAll(async () => {
    app = await TestApp.start(TextModule, createAdapter(), (created) => {
      created.use(compression());
    });

    origin = await app.getUrl();
  });

  beforeEach(() => {
    finish = Promise.withResolvers();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['/text', text],
    ['/json', JSON.stringify({ text })],
    ['/stream', text + text],
    ['/parts', text],
    ['/continued', text + text],
  ])('compresses %s', async (path, body) => {
    // When
    const response = await ask(path);

    // Then
    expect(response.headers.get('content-encoding')).toBe('gzip');
    expect(response.headers.get('vary')).toContain('Accept-Encoding');
    expect(await response.text()).toBe(body);
  });

  it.each([
    ['/short', 'short'],
    ['/image', text],
    ['/events', `id: 1\ndata: ${text}\n\nid: 2\ndata: last\n\n`], // Nest forbids it to transform these
  ])('leaves %s as it is', async (path, body) => {
    // When
    const response = await ask(path);

    // Then
    expect(response.headers.get('content-encoding')).toBeNull();
    expect((await response.text()).trimStart()).toBe(body);
  });

  it.each([
    ['/refused', 403],
    ['/ended', 403],
    ['/changed', 202],
  ])('keeps the status of an answer that is over: %s', async (path, status) => {
    // When
    const response = await ask(path);

    // Then
    expect(response.status).toBe(status);
    expect(response.headers.get('content-encoding')).toBe('gzip');
    expect(await response.json()).toEqual({ text });
  });

  it('refuses a second answer after end()', async () => {
    // Given
    refused.mockReset();

    // When
    await (await ask('/ended')).text();

    // Then
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it('compresses nothing for a client that cannot read it', async () => {
    // When
    const response = await ask('/text', { headers: { 'accept-encoding': 'identity' } });

    // Then
    expect(response.headers.get('content-encoding')).toBeNull();
    expect(await response.text()).toBe(text);
  });

  it('sends what was flushed before the answer ends', async () => {
    // Given
    const response = await ask('/flushed');
    const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();

    // When
    const first = await reader?.read();

    finish.resolve();

    const last = await reader?.read();

    // Then
    expect([first?.value, last?.value]).toEqual(['first', 'last']);
  });
});
