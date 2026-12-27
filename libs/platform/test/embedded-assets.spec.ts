import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { $ } from 'bun';

describe('app.useStaticAssets() with files embedded in an executable', () => {
  let folder: string;
  let program: string;
  let server: Bun.Subprocess<'ignore', 'pipe', 'inherit'>;
  let origin: string;

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), 'embedded-'));
    program = join(folder, 'program');

    // Bun resolves the folder of the assets from where it runs
    await $`${process.execPath} build --compile --asset=public --external=@nestjs/microservices --external=@nestjs/websockets --outfile=${program} embedded-assets.ts`
      .cwd(join(import.meta.dir, 'fixtures'))
      .quiet();

    server = Bun.spawn([program], { cwd: folder, stdout: 'pipe', stderr: 'inherit' });

    const { value } = await server.stdout.getReader().read();

    origin = new TextDecoder().decode(value).trim();
  }, 60_000);

  afterAll(async () => {
    server.kill();
    await server.exited;
    await rm(folder, { recursive: true });
  });

  const ask = (path: string, headers: Record<string, string> = {}): Promise<Response> =>
    fetch(`${origin}${path}`, { headers, redirect: 'manual' });

  it.each([
    ['/index.html', '<h1>embedded</h1>\n', 'text/html; charset=utf-8'],
    ['/', '<h1>embedded</h1>\n', 'text/html; charset=utf-8'],
    ['/docs/numbers.txt', '0123456789', 'text/plain; charset=utf-8'],
  ])('serves %s', async (path, text, type) => {
    // When
    const response = await ask(path);

    // Then
    expect([response.status, await response.text()]).toEqual([200, text]);
    expect(response.headers.get('content-type')).toBe(type);
    expect(response.headers.get('content-length')).toBe(String(text.length));
  });

  it('takes the time of the executable, so that a new build is not taken for the old one', async () => {
    // When
    const response = await ask('/index.html');
    const etag = response.headers.get('etag') ?? '';

    // Then
    const { mtime } = await stat(program);

    expect(response.headers.get('last-modified')).toBe(mtime.toUTCString());
    expect((await ask('/index.html', { 'if-none-match': etag })).status).toBe(304);
  });

  it.each([
    ['a part', { range: 'bytes=2-4' }, 206, '234'],
    [
      'all to a client whose part is of another file',
      { range: 'bytes=2-4', 'if-range': '"old"' },
      200,
      '0123456789',
    ],
  ])('sends %s', async (_what, headers, status, text) => {
    // When
    const response = await ask('/docs/numbers.txt', headers);

    // Then
    expect([response.status, await response.text()]).toEqual([status, text]);
  });

  it.each([
    ['/docs', 301],
    ['/missing.txt', 404],
    ['/docs/', 404],
    ['/%2e%2e/main.ts', 404],
  ])('answers %s with %i', async (path, status) => {
    expect((await ask(path)).status).toBe(status);
  });
});
