import { createReadStream, unlinkSync } from 'node:fs';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Controller, Get, Module, StreamableFile } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { Loopback } from '../../../testing/loopback.ts';
import { BunAdapter } from '../../bun.adapter.ts';
import { FileSource } from '../file-source.ts';

const isLinux = process.platform === 'linux';

// It says that it is empty; others than Linux have none
const systemFile = isLinux ? '/proc/version' : import.meta.path;

@Controller()
class SystemController {
  @Get('version')
  public read(): StreamableFile {
    return new StreamableFile(createReadStream(systemFile));
  }
}

@Module({ controllers: [SystemController] })
class SystemModule {}

describe('FileSource', () => {
  it('leaves a file that says it is empty to its stream', async () => {
    // Given
    const path = join(tmpdir(), `empty-${Bun.randomUUIDv7()}`);

    await Bun.write(path, '');

    const source = createReadStream(path);

    // When
    const sut = FileSource.isUntouched(source) ? await FileSource.open(source) : undefined;

    // Then
    expect(sut).toBeNull();
    source.destroy();
    await rm(path);
  });

  it.each([
    ['as a whole', {}, 100_000],
    ['from a place in it', { start: 10, end: 80_009 }, 80_000],
  ])(
    'sends a file that the application has opened, %s, from there and on Linux with its length',
    async (_how, part, size) => {
      // Given: as the local disk of "@nestjs/storage"
      const folder = await mkdtemp(join(tmpdir(), 'opened-'));
      const path = join(folder, 'file.txt');
      const bytes = crypto.getRandomValues(new Uint8Array(50_000)).toHex();

      await Bun.write(path, bytes);

      const adapter = new BunAdapter();

      adapter.initHttpServer({});

      const closed = Promise.withResolvers<void>();

      adapter.get('/', async (_request, response) => {
        const handle = await open(path);

        // As one that looks at the type of the file first
        await handle.read(new Uint8Array(100), 0, 100, null);

        const source = createReadStream('', { fd: handle, start: 0, autoClose: true, ...part });

        source.once('close', closed.resolve);
        response.send(source);
      });

      await Loopback.listen(adapter.getHttpServer());

      // When
      const sut = await fetch(Loopback.buildOrigin(adapter.getHttpServer()));
      const text = await sut.text();

      // Then
      const { start = 0 }: { start?: number } = part;

      expect(sut.headers.get('content-length')).toBe(isLinux ? String(size) : null);
      expect(text === bytes.slice(start, start + size)).toBeTrue();

      // The descriptor is given back, or the test never ends
      await closed.promise;

      await adapter.close();
      await rm(folder, { recursive: true });
    },
  );

  it('sends a file whole that is deleted once its stream has closed', async () => {
    // Given
    const adapter = new BunAdapter();
    const folder = await mkdtemp(join(tmpdir(), 'exports-'));
    const size = 5_000_000;
    let deletions = 0;

    adapter.initHttpServer({});

    adapter.get('/', async (_request, response) => {
      const path = join(folder, Bun.randomUUIDv7());

      await Bun.write(path, new Uint8Array(size).fill(7));

      response.send(
        createReadStream(path).once('close', () => {
          deletions++;
          unlinkSync(path);
        }),
      );
    });

    await Loopback.listen(adapter.getHttpServer());

    const origin = Loopback.buildOrigin(adapter.getHttpServer());

    // When
    const sut = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const response = await fetch(origin);
        const bytes = await response.bytes();

        return [response.headers.get('content-length'), bytes.length, bytes.at(-1)];
      }),
    );

    // Then
    expect(sut).toEqual(sut.map(() => [String(size), size, 7]));
    expect(deletions).toBe(20);
    await adapter.close();
    await rm(folder, { recursive: true });
  });

  it('leaves an opened file to its stream when nobody knows how far it was read', async () => {
    // Given
    const handle = await open(import.meta.path);
    const sut = createReadStream('', { fd: handle, autoClose: true });

    // Then
    expect(FileSource.isUntouched(sut)).toBeFalse();
    sut.destroy();
  });

  it('sends a file of the system whole', async () => {
    // Given
    const app = await NestFactory.create(SystemModule, new BunAdapter(), { logger: false });

    await app.listen(0, Loopback.host);

    // When
    const sut = await fetch(`${await app.getUrl()}/version`);

    // Then
    expect(await sut.text()).toBe(await Bun.file(systemFile).text());
    await app.close();
  });
});
