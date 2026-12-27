import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = new URL('./', import.meta.url).pathname;

const build = async (script: string, target: string): Promise<void> => {
  const command = script
    .replace('src/main.ts', `${folder}main.ts`)
    .replace('--outfile cats', `--outfile ${target}`)
    .replace(
      'bun build',
      `bun build --tsconfig-override=${folder}../../tsconfig.json`,
    );

  await Bun.$`sh -c ${command}`.cwd(folder).quiet();
};

/** What it prints until it listens, and its answer. */
const run = async (
  command: string[],
  cwd: string,
): Promise<{ log: string; cat: unknown; asset: number }> => {
  const free = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port = 0 } = free;

  await free.stop(true);

  await using app = Bun.spawn(command, {
    cwd,
    stdout: 'pipe',
    env: { ...Bun.env, NO_COLOR: '1', PORT: String(port) },
  });

  const decoder = new TextDecoder();
  let log = '';

  for await (const part of app.stdout) {
    log += decoder.decode(part);

    if (log.includes('successfully started')) break;
  }

  let response = await fetch(`http://127.0.0.1:${port}/cats/Tom`).catch(
    () => null,
  );

  // The log line comes a moment before the port is open
  while (!response) {
    // oxlint-disable-next-line no-await-in-loop -- see above
    response = await fetch(`http://127.0.0.1:${port}/cats/Tom`).catch(() => null);
  }

  const page = await fetch(`http://127.0.0.1:${port}/assets/index.html`);

  return { log, cat: await response.json(), asset: page.status };
};

describe('Production / Executables', () => {
  let target: string;

  beforeAll(async () => {
    target = await mkdtemp(join(tmpdir(), 'executables-'));
  });

  afterAll(async () => {
    await rm(target, { recursive: true });
  });

  it.each([
    ['an executable', (script: string): string => script],
    [
      'an executable compiled ahead of time',
      (script: string): string => script.replace('--compile', '--compile --aot'),
    ],
  ])('builds %s that needs no other file', async (name, change) => {
    const file = join(target, name.replaceAll(' ', '-'));

    await build(change(await Bun.file(`${folder}build.sh`).text()), file);

    const { cat, log } = await run([file], target);

    expect(cat).toEqual({ name: 'Tom', breed: 'Maine Coon' });
    expect(log).toContain('[InstanceLoader] AppModule');
  });

  it('builds one with a gateway, when another package is left out', async () => {
    const script = await Bun.file(`${folder}build.sh`).text();
    const file = join(target, 'with-gateway');

    await build(
      script
        .replace('src/main.ts', `${folder}gateway/main.ts`)
        .replace('@nestjs/websockets', '@nestjs/platform-socket.io'),
      file,
    );

    expect((await run([file], target)).cat).toEqual({
      name: 'Tom',
      breed: 'Maine Coon',
    });
  });

  it('takes a folder along, and serves it', async () => {
    const file = join(target, 'with-folder');
    const script = await Bun.file(`${folder}build.sh`).text();
    const command = script
      .replace('--compile src/main.ts', '--compile --asset=public main.ts')
      .replace('--outfile cats', `--outfile ${file}`)
      .replace(
        'bun build',
        `bun build --tsconfig-override=${folder}../../tsconfig.json`,
      );

    await Bun.$`sh -c ${command}`.cwd(`${folder}folder`).quiet();

    const { cat, asset } = await run([file], target);

    expect(cat).toEqual({ page: '<p>Tom</p>\n' });
    expect(asset).toBe(200);
  });

  it('builds a bundle that Bun runs', async () => {
    const script = await Bun.file(`${folder}build.sh`).text();
    const file = join(target, 'cats.js');

    await build(script.replace('--compile', '--target=bun'), file);

    expect((await run(['bun', file], target)).cat).toEqual({
      name: 'Tom',
      breed: 'Maine Coon',
    });
  });

  it('loses the names of classes with --minify, unless told to keep them', async () => {
    const script = await Bun.file(`${folder}build.sh`).text();
    const file = join(target, 'small.js');

    await build(script.replace('--compile', '--target=bun --minify'), file);
    expect((await run(['bun', file], target)).log).not.toContain('AppModule');

    await build(
      script.replace('--compile', '--target=bun --minify --keep-names'),
      file,
    );
    expect((await run(['bun', file], target)).log).toContain('AppModule');
  });
});
