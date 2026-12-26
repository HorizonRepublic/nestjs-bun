import { once } from 'node:events';
import { mkdtemp, readdir, readlink, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  Controller,
  Get,
  HttpStatus,
  Module,
  Param,
  Post,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import type { INestApplication, StreamableFile, Type } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-node';
import { LocalDisk, serveFile, StorageDisk, StorageModule, uploadToDisk } from '@nestjs/storage';
import type { StoredUpload } from '@nestjs/storage';

import { TestApp } from './testing/test-app.ts';

const largeKey = 'large.bin';
const largeSize = 2 ** 25;

// The file of a download is closed: by the client that leaves, or once Bun has opened it itself
let closed = Promise.withResolvers<void>();

// Bun opens the file of a stream itself on Linux, where the process can tell
const isOpen = async (key: string): Promise<boolean> => {
  if (process.platform !== 'linux') return false;

  const folder = '/proc/self/fd';
  const names = await readdir(folder);

  const paths = await Promise.all(
    names.map((name) => readlink(join(folder, name)).catch(() => '')),
  );

  return paths.some((path) => path.endsWith(key));
};

const waitUntilClosed = async (key: string): Promise<void> => {
  // oxlint-disable-next-line no-await-in-loop -- looks again after a pause; the timeout of the test ends it
  while (await isOpen(key)) await Bun.sleep(1);
};

@Controller('files')
class FilesController {
  constructor(private readonly disk: StorageDisk) {}

  @Post()
  @UseInterceptors(
    FileInterceptor('file', { storage: uploadToDisk({ contentTypes: ['image/png'] }) }),
  )
  public upload(@UploadedFile() { key, size }: StoredUpload): object {
    return { key, size };
  }

  @Get(':key')
  public async download(
    @Param('key') key: string,
    @Req() req: object,
    @Res({ passthrough: true }) res: object,
  ): Promise<StreamableFile | undefined> {
    const file = await serveFile(this.disk, key, { req, res });

    file?.getStream().once('close', () => {
      closed.resolve();
    });

    return file;
  }
}

const createModule = (disk: LocalDisk): Type => {
  @Module({
    imports: [StorageModule.forRoot({ disks: { files: disk } })],
    controllers: [FilesController],
  })
  class FilesModule {}

  return FilesModule;
};

const pngSignature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = Uint8Array.from({ length: 100_000 }, (_, index) => pngSignature[index] ?? index % 251);

describe.each(TestApp.adapters)('@nestjs/storage on %s', (name, createAdapter) => {
  let app: INestApplication;
  let folder: string;
  let url: string;

  // Bun drops the length of a stream, and opens the file of one itself only on Linux
  const tellsLength = name !== 'BunAdapter' || process.platform === 'linux';

  const upload = async (content: string | Uint8Array<ArrayBuffer>): Promise<Response> => {
    const body = new FormData();

    body.append('file', new File([content], 'cat.png', { type: 'image/png' }));

    return fetch(url, { method: 'POST', body });
  };

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'ecosystem-storage-'));

    const disk = new LocalDisk({ root: folder });

    await disk.put(largeKey, new Uint8Array(largeSize));
    await disk.put('cat.png', png);
    app = await TestApp.start(createModule(disk), createAdapter());
    url = `${await app.getUrl()}/files`;
  });

  beforeEach(() => {
    closed = Promise.withResolvers();
  });

  afterAll(async () => {
    await app.close();
    await rm(folder, { recursive: true });
  });

  it('stores an upload and gives the same bytes back', async () => {
    // When
    const response = await upload(png);
    const { key, size } = Object(await response.json());
    const download = await fetch(`${url}/${key}`);

    // Then
    expect([response.status, size]).toEqual([HttpStatus.CREATED, png.length]);
    expect(download.headers.get('content-type')).toBe('image/png');
    expect(download.headers.get('etag')).toBeString();
    expect(download.headers.get('content-length')).toBe(tellsLength ? String(png.length) : null);
    expect(Bun.hash(await download.bytes())).toBe(Bun.hash(png));
  });

  it('refuses an upload that is not what it says', async () => {
    expect((await upload('<script>')).status).toBe(HttpStatus.UNSUPPORTED_MEDIA_TYPE);
  });

  it.each([
    ['bytes=10-19', 10, 20],
    ['bytes=99990-', 99_990, 100_000],
    ['bytes=-5', 99_995, 100_000],
  ])('answers the range %s', async (range, start, end) => {
    // When
    const response = await fetch(`${url}/cat.png`, { headers: { range } });

    // Then
    expect(response.status).toBe(HttpStatus.PARTIAL_CONTENT);
    expect(response.headers.get('content-range')).toBe(`bytes ${start}-${end - 1}/100000`);
    expect(await response.bytes()).toEqual(png.slice(start, end));
  });

  it('sends no file for a range past the end, nor one that the client has', async () => {
    // Given
    const etag = (await fetch(`${url}/cat.png`, { method: 'HEAD' })).headers.get('etag') ?? '';

    // When
    const beyond = await fetch(`${url}/cat.png`, { headers: { range: 'bytes=100000-' } });
    const known = await fetch(`${url}/cat.png`, { headers: { 'if-none-match': etag } });

    // Then
    expect(beyond.status).toBe(HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE);
    expect([known.status, await known.text()]).toEqual([HttpStatus.NOT_MODIFIED, '']);
  });

  it('lets go of the file when the client leaves', async () => {
    // Given: one that reads no more, as fetch() would take the whole file by itself
    const { hostname, port, pathname } = new URL(`${url}/${largeKey}`);
    const client = connect(Number(port), hostname);

    client.write(`GET ${pathname} HTTP/1.1\r\nHost: ${hostname}\r\n\r\n`);
    await once(client, 'readable');

    // When
    client.destroy();

    // Then: where Bun has opened the file itself, only the second waits for the client
    await closed.promise;
    await waitUntilClosed(largeKey);

    expect(await isOpen(largeKey)).toBeFalse();
  });
});
