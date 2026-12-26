import { once } from 'node:events';
import fileSystem, {
  chmodSync,
  createReadStream,
  existsSync,
  openSync,
  readSync,
  ReadStream,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { mkdtemp, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as wait } from 'node:timers/promises';

import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Logger,
  Req,
  Res,
  StreamableFile,
  Header,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

import { FileAccess } from '../src/adapters/utils/file-access.ts';
import type { BunHttpRequest, BunHttpResponse } from '../src/index.ts';
import { BunAdapter } from '../src/index.ts';
import { Loopback } from '../src/testing/loopback.ts';
import { TestingApp } from '../src/testing/testing-app.ts';
import { TestingRequest } from '../src/testing/testing-request.ts';

const text = '0123456789';
const watched = jest.fn();
let folder: string;
let shared: number | undefined;

const findPath = (name: string): string => join(folder, name);

class ShoutingStream extends ReadStream {
  public override push(part: unknown): boolean {
    return super.push(part instanceof Uint8Array ? Buffer.concat([part, Buffer.from('!')]) : part);
  }
}

const failLater = async function* failLater(): AsyncGenerator<string> {
  yield 'first';
  await wait(5);

  throw new RangeError('the source broke');
};

// As JavaScript allows, whatever the type says
const failInHandler = async (): Promise<void> => {
  await wait(1);

  throw new RangeError('the handler broke');
};

let closed = Promise.withResolvers<void>();

// Numbers the files of /racing
let racers = 0;

@Controller()
class FilesController {
  @Get('whole')
  public sendWhole(): StreamableFile {
    return new StreamableFile(createReadStream(findPath('server-name.txt')));
  }

  @Get('unranged')
  public sendUnranged(@Req() request: BunHttpRequest): StreamableFile {
    delete request.headers['range'];

    return this.sendWhole();
  }

  @Get('unsplit')
  @Header('Accept-Ranges', 'none')
  public sendUnsplit(): StreamableFile {
    return this.sendWhole();
  }

  @Get('named')
  public sendNamed(): StreamableFile {
    return new StreamableFile(createReadStream(findPath('server-name.txt')), {
      type: 'text/x-custom',
      disposition: 'attachment; filename="client.txt"',
      length: text.length,
    });
  }

  @Get('part')
  public sendPart(): StreamableFile {
    return new StreamableFile(createReadStream(findPath('server-name.txt'), { start: 2, end: 4 }));
  }

  @Get('encoded')
  public sendEncoded(): StreamableFile {
    return new StreamableFile(createReadStream(findPath('server-name.txt'), 'hex'));
  }

  @Get('bytes')
  public sendBytes(): StreamableFile {
    return new StreamableFile(Buffer.from(text));
  }

  @Get('replaced')
  public async sendReplaced(): Promise<StreamableFile> {
    const path = findPath('replaced.txt');

    await writeFile(path, 'old content');

    const source = createReadStream(path);

    await new Promise((resolve) => source.once('open', resolve));
    await writeFile(findPath('new.txt'), 'new');
    await rename(findPath('new.txt'), path);

    return new StreamableFile(source);
  }

  @Get('racing')
  public sendRacing(): StreamableFile {
    const id = racers++;

    // One file for each request, or the next one could replace it before it is open
    const path = findPath(`racing-${id}.txt`);
    const other = findPath(`other-${id}.txt`);

    writeFileSync(path, `chosen ${id}`);

    const source = createReadStream(path);

    // Another file takes the name as soon as this one is open
    source.once('open', () => {
      writeFileSync(other, 'other!');
      renameSync(other, path);
    });

    return new StreamableFile(source);
  }

  @Get('masked')
  public sendMasked(): StreamableFile {
    const masking = {
      ...fileSystem,
      read: (...args: unknown[]): void => {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what Node passes last
        const callback = args.pop() as (error: Error | null, count: number, bytes: Buffer) => void;

        Reflect.apply(fileSystem.read, fileSystem, [
          ...args,
          (error: Error | null, count: number, bytes: Buffer): void => {
            callback(error, count, bytes.fill('x', 0, count));
          },
        ]);
      },
    };

    return new StreamableFile(createReadStream(findPath('server-name.txt'), { fs: masking }));
  }

  @Get('watched')
  public sendWatched(): StreamableFile {
    const source = createReadStream(findPath('server-name.txt'));

    source.on('end', () => watched('end')).on('close', () => watched('close'));

    return new StreamableFile(source);
  }

  @Get('unshifted')
  public sendUnshifted(): StreamableFile {
    const source = createReadStream(findPath('server-name.txt'));

    source.unshift(Buffer.from('header '));

    return new StreamableFile(source);
  }

  @Get('positioned')
  public sendPositioned(): StreamableFile {
    const descriptor = openSync(findPath('server-name.txt'), 'r');

    readSync(descriptor, Buffer.alloc(3));

    return new StreamableFile(createReadStream('', { fd: descriptor }));
  }

  @Get('shared')
  public sendShared(): StreamableFile {
    shared ??= openSync(findPath('server-name.txt'), 'r');

    return new StreamableFile(createReadStream('', { fd: shared, autoClose: false, start: 0 }));
  }

  @Get('locked')
  public sendLocked(): StreamableFile {
    const path = findPath('locked.txt');

    writeFileSync(path, 'locked');

    const source = createReadStream(path);

    source.once('open', () => {
      chmodSync(path, 0);
    });

    return new StreamableFile(source);
  }

  @Get('subclass')
  public sendSubclass(): StreamableFile {
    // Its types take only the options of a Readable
    const source: ReadStream = Reflect.construct(ShoutingStream, [findPath('server-name.txt')]);

    return new StreamableFile(source);
  }

  @Get('flushed')
  public sendFlushed(@Res({ passthrough: true }) response: BunHttpResponse): StreamableFile {
    response.type('application/x-early').flushHeaders();

    return this.sendWhole();
  }

  @Get('temporary')
  public async sendTemporary(
    @Res({ passthrough: true }) response: BunHttpResponse,
  ): Promise<StreamableFile> {
    const path = findPath('temporary.txt');

    await writeFile(path, 'temporary');
    response.on('finish', () => void unlink(path));

    return new StreamableFile(createReadStream(path));
  }

  @Get('system')
  public sendSystem(): StreamableFile {
    const path = process.platform === 'linux' ? '/sys/class/net/lo/mtu' : 'server-name.txt';

    return new StreamableFile(createReadStream(resolve(folder, path)));
  }

  @Get('deleted')
  public async sendDeleted(): Promise<StreamableFile> {
    const path = findPath('deleted.txt');

    await writeFile(path, 'deleted');

    const source = createReadStream(path);

    await once(source, 'open');
    await unlink(path);

    return new StreamableFile(source);
  }

  @Get('missing')
  public sendMissing(): StreamableFile {
    return new StreamableFile(createReadStream(findPath('none.txt')));
  }

  @Get('handled')
  public sendHandled(): StreamableFile {
    return this.sendMissing().setErrorHandler((error, response) => {
      const state = [response.destroyed, response.headersSent, response.statusCode].join();

      response.statusCode = HttpStatus.NOT_FOUND;
      response.send(`${state} ${'code' in error ? String(error.code) : ''}`);
    });
  }

  @Get('ended')
  public end(): StreamableFile {
    return this.sendMissing().setErrorHandler((_error, response) => {
      response.end();
    });
  }

  @Get('cut')
  public cut(): StreamableFile {
    return this.sendMissing().setErrorHandler((_error, response) => {
      response.destroy?.();
    });
  }

  @Get('mishandled')
  public mishandle(): StreamableFile {
    // oxlint-disable-next-line typescript/no-misused-promises -- what the test is about
    return this.sendMissing().setErrorHandler(failInHandler);
  }

  @Get('closed')
  public sendClosed(): StreamableFile {
    return new StreamableFile(createReadStream(findPath('server-name.txt')).destroy());
  }

  @Get('closing')
  public sendClosing(): StreamableFile {
    const source = new Readable({ read: (): void => undefined });

    setTimeout(() => source.destroy(), 5);

    return new StreamableFile(source);
  }

  @Get('failing')
  public fail(): StreamableFile {
    return new StreamableFile(Readable.from(failLater()));
  }

  @Get('objects')
  public sendObjects(): StreamableFile {
    return new StreamableFile(Readable.from([{ a: 1 }]));
  }

  @Get('endless')
  public sendEndless(): StreamableFile {
    let isFirst = true;

    const source = new Readable({
      read(): void {
        if (isFirst) this.push('a');
        isFirst = false;
      },
    });

    source.once('close', () => {
      setImmediate(closed.resolve);
    });

    return new StreamableFile(source).setErrorHandler(watched);
  }

  @Get('strings')
  public sendStrings(): StreamableFile {
    return new StreamableFile(Readable.from(['a', 'b']));
  }

  @Get('nothing')
  @HttpCode(HttpStatus.NO_CONTENT)
  public sendNothing(): StreamableFile {
    return this.sendWhole();
  }

  @Get('generated')
  public async *generate(): AsyncGenerator<string> {
    yield 'a';
    await wait(1);
    yield 'b';
  }
}

describe('StreamableFile on BunAdapter', () => {
  let app: INestApplication;
  let origin: string;
  let errors: ReturnType<typeof jest.spyOn>;

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'streamable-file-'));
    await writeFile(findPath('server-name.txt'), text);
  });

  beforeEach(async () => {
    errors = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    app = await TestingApp.create(FilesController);
    await app.listen(0, Loopback.host);
    origin = await app.getUrl();
  });

  afterEach(async () => {
    errors.mockRestore();
    await app.close();
  });

  afterAll(async () => {
    await rm(folder, { recursive: true });
  });

  it('sends a file with its length, and without its name on the server', async () => {
    // When
    const sut = await fetch(`${origin}/whole`);

    // Then
    expect(await sut.text()).toBe(text);
    expect(sut.headers.get('content-length')).toBe('10');
    expect(sut.headers.get('content-type')).toBe('application/octet-stream');
    expect(JSON.stringify(sut.headers.toJSON())).not.toContain('server-name');
  });

  it('keeps the type, name and length the handler gave', async () => {
    // When
    const sut = await fetch(`${origin}/named`, { method: 'HEAD' });

    // Then
    expect(sut.headers.get('content-length')).toBe('10');
    expect(sut.headers.get('content-type')).toBe('text/x-custom');
    expect(sut.headers.get('content-disposition')).toBe('attachment; filename="client.txt"');
  });

  it('answers a range of a file, so a download can go on', async () => {
    // When
    const sut = await fetch(`${origin}/whole`, { headers: { range: 'bytes=7-' } });

    // Then
    expect(sut.status).toBe(HttpStatus.PARTIAL_CONTENT);
    expect(sut.headers.get('content-range')).toBe('bytes 7-9/10');
    expect(await sut.text()).toBe('789');
  });

  it('sends the whole file when middleware has taken the range away', async () => {
    // When
    const sut = await fetch(`${origin}/unranged`, { headers: { range: 'bytes=7-' } });

    // Then
    expect([sut.status, await sut.text()]).toEqual([HttpStatus.OK, text]);
  });

  it('sends the whole file when the handler refuses ranges', async () => {
    // When
    const refused = await fetch(`${origin}/unsplit`, { headers: { range: 'bytes=7-' } });

    // Then
    expect(refused.status).toBe(HttpStatus.OK);
    expect(refused.headers.get('accept-ranges')).toBe('none');
    expect(await refused.text()).toBe(text);
  });

  it.each([
    ['part', '234'],
    ['bytes', text],
  ])('sends /%s with its length', async (path, body) => {
    // When
    const sut = await fetch(`${origin}/${path}`);

    // Then
    expect(await sut.text()).toBe(body);
    expect(sut.headers.get('content-length')).toBe(String(body.length));
  });

  it.each([
    ['encoded', Buffer.from(text).toString('hex')],
    ['strings', 'ab'],
    ['generated', 'ab'],
    ['replaced', 'old content'],
    ['masked', 'x'.repeat(text.length)],
    ['unshifted', `header ${text}`],
    ['subclass', `${text}!`],
    ['positioned', text.slice(3)],
    ['shared', text],
    ['locked', 'locked'],
  ])('sends what the stream of /%s reads', async (path, body) => {
    // When
    const sut = await fetch(`${origin}/${path}`);

    // Then
    expect(await sut.text()).toBe(body);
  });

  it('asks no error handler when the client leaves', async () => {
    // Given
    closed = Promise.withResolvers<void>();
    watched.mockClear();

    const leaving = new AbortController();
    const sut = await fetch(`${origin}/endless`, { signal: leaving.signal });

    await sut.body?.getReader().read();

    // When
    leaving.abort();
    await closed.promise;

    // Then
    expect(watched).not.toHaveBeenCalled();
  });

  it('leaves a descriptor of the application open', async () => {
    // When
    const answers = [await fetch(`${origin}/shared`), await fetch(`${origin}/shared`)];

    // Then
    expect(await Promise.all(answers.map((answer) => answer.text()))).toEqual([text, text]);
  });

  it('sends the file that was opened, whatever has its name by now', async () => {
    // When
    const answers = await Promise.all(
      Array.from({ length: 50 }, async () => (await fetch(`${origin}/racing`)).text()),
    );

    // Then
    expect(new Set(answers)).toEqual(new Set(answers.map((_answer, id) => `chosen ${id}`)));
  });

  it('gives a client longer to take a file than a short answer', async () => {
    // Given
    const limits: number[] = [];

    const { res } = TestingRequest.create(
      undefined,
      {},
      {
        timeout: (_request, seconds) => limits.push(seconds),
      },
    );

    // When
    app
      .getHttpAdapter()
      .reply(res, new StreamableFile(createReadStream(findPath('server-name.txt'))));

    await res.takeResult();

    // Then
    expect(limits).toEqual([120]);
  });

  it('sends a file whose handler has sent the headers already', async () => {
    // When
    const sut = await fetch(`${origin}/flushed`);

    // Then
    expect(sut.headers.get('content-type')).toBe('application/x-early');
    expect(await sut.text()).toBe(text);
  });

  it('ends a request whose status turns invalid while the file is opened', async () => {
    // Given
    const { res } = TestingRequest.create();
    const result = res.takeResult();

    app
      .getHttpAdapter()
      .reply(res, new StreamableFile(createReadStream(findPath('server-name.txt'))));

    // When
    res.status(Number.NaN);

    // Then
    await expect((await result).text()).rejects.toBeUndefined();
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it('emits "end" and "close" of a source somebody listens to', async () => {
    // Given
    watched.mockReset();

    // When
    const sut = await fetch(`${origin}/watched`);

    // Then
    expect(await sut.text()).toBe(text);
    await wait(20);
    expect(watched.mock.calls).toEqual([['end'], ['close']]);
  });

  it('sends a file that is deleted once the response has finished', async () => {
    // When
    const sut = await fetch(`${origin}/temporary`);

    // Then
    expect(await sut.text()).toBe('temporary');
    await wait(20);
    expect(existsSync(findPath('temporary.txt'))).toBe(false);
  });

  it('sends a file of the system, which tells a wrong size on Linux', async () => {
    // When
    const sut = await fetch(`${origin}/system`);

    // Then
    expect(await sut.text()).toMatch(/^\d+\n?$/);
  });

  it('sends a file that was deleted once its stream was open', async () => {
    // When
    const sut = await fetch(`${origin}/deleted`);

    // Then
    expect(await sut.text()).toBe('deleted');
  });

  it('sends the stream itself when its file cannot be opened again', async () => {
    // Given
    const access = jest
      .spyOn(FileAccess, 'assertReadable')
      .mockRejectedValueOnce(new Error('no longer there'));

    // When
    const sut = await fetch(`${origin}/deleted`);

    // Then
    expect(await sut.text()).toBe('deleted');
    expect(access).toHaveBeenCalledTimes(1);
    access.mockRestore();
  });

  it.each(['strings', 'encoded'])('answers HEAD for /%s without reading it', async (path) => {
    // When
    const sut = await fetch(`${origin}/${path}`, { method: 'HEAD' });

    // Then
    expect(sut.status).toBe(HttpStatus.OK);
    expect(sut.headers.get('content-type')).toBe('application/octet-stream');
  });

  it('sends no body with a status that has none', async () => {
    // When
    const sut = await fetch(`${origin}/nothing`);

    // Then
    expect(sut.status).toBe(HttpStatus.NO_CONTENT);
    expect(await sut.text()).toBe('');
  });

  it('shows libraries that replace write() every part', async () => {
    // Given
    const parts: string[] = [];

    await app.close();
    app = await TestingApp.create();

    app.use((_request: unknown, response: BunHttpResponse) => {
      const write = response.write.bind(response);

      response.write = (part, ...rest): boolean => {
        parts.push(typeof part === 'string' ? part : new TextDecoder().decode(part));

        return write(part, ...rest);
      };

      app
        .getHttpAdapter()
        .reply(response, new StreamableFile(createReadStream(findPath('server-name.txt'))));
    });

    await app.listen(0, Loopback.host);

    // When
    const sut = await fetch(`${await app.getUrl()}/any`);

    // Then
    expect(await sut.text()).toBe(text);
    expect(parts).toEqual([text]);
  });

  it.each<[string, (response: BunHttpResponse) => void]>([
    ['by middleware with a time limit', (response): void => void response.status(503).send('late')],
    ['in parts', (response): void => void (response.write('a'), response.end())],
    ['by nobody, as its client was cut', (response): void => void response.destroy()],
  ])('is released when the request was answered %s before', async (_who, answer) => {
    // Given
    const { res } = TestingRequest.create();
    const source = Readable.from(['never read']);

    // Whoever listens takes the one "close" there is
    res.on('close', () => undefined);
    answer(res);
    await new Promise(setImmediate);

    // When
    new BunAdapter().reply(res, new StreamableFile(source));

    // Then
    expect(source.destroyed).toBe(true);
  });

  describe('a source that fails', () => {
    it.each(['missing', 'closed', 'closing', 'objects'])(
      'answers 400 for /%s, and logs the reason',
      async (path) => {
        // When
        const sut = await fetch(`${origin}/${path}`);

        // Then
        expect(sut.status).toBe(HttpStatus.BAD_REQUEST);
        expect(await sut.text()).toBe('Bad Request');
        expect(errors).toHaveBeenCalledTimes(1);
      },
    );

    it('answers HEAD for a missing file with 400 too', async () => {
      // When
      const { status } = await fetch(`${origin}/missing`, { method: 'HEAD' });

      // Then
      expect(status).toBe(HttpStatus.BAD_REQUEST);
    });

    it('lets the error handler of the application answer', async () => {
      // When
      const handled = await fetch(`${origin}/handled`);
      const ended = await fetch(`${origin}/ended`);

      // Then
      expect(handled.status).toBe(HttpStatus.NOT_FOUND);
      expect(await handled.text()).toBe('false,false,200 ENOENT');
      expect(await ended.text()).toBe('');
    });

    it.each(['cut', 'mishandled', 'failing'])('cuts the connection for /%s', async (path) => {
      // When
      const sut = fetch(`${origin}/${path}`).then((response) => response.text());

      // Then
      await expect(sut).rejects.toThrow('closed');
    });
  });
});
