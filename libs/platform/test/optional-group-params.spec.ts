import { Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { AbstractHttpAdapter } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';

import { BunAdapter } from '../src/index.ts';
import type { BunHttpRequest, BunHttpResponse } from '../src/index.ts';

@Module({})
class EmptyModule {}

const adapters: readonly [string, () => AbstractHttpAdapter][] = [
  ['BunAdapter', (): AbstractHttpAdapter => new BunAdapter()],
  ['NodeAdapter', (): AbstractHttpAdapter => new NodeAdapter()],
];

describe.each(adapters)('Paths that a request can match in two ways, on %s', (_name, create) => {
  let app: INestApplication;

  beforeEach(async () => {
    app = await NestFactory.create(EmptyModule, create(), { logger: false });
  });

  afterEach(async () => {
    await app.close();
  });

  const ask = async (paths: readonly string[], url: string): Promise<unknown> => {
    for (const path of paths) {
      app.getHttpAdapter().get(path, ({ params }: BunHttpRequest, response: BunHttpResponse) => {
        response.end(JSON.stringify([path, params]));
      });
    }

    await app.listen(0, '127.0.0.1');

    return (await fetch(`${await app.getUrl()}${url}`)).json();
  };

  it.each<[string, string, object]>([
    [
      '/repos/:owner{/:team}/:name.git/*path',
      '/repos/acme/secret.git/public.git/info',
      { owner: 'acme', team: 'secret.git', name: 'public', path: ['info'] },
    ],
    [
      '/repos/:owner{/:team}/:name.git/*path',
      '/repos/a/b.git/x',
      { owner: 'a', name: 'b', path: ['x'] },
    ],
    ['/f/:name.tar{.:ext}', '/f/public.tar.tar', { name: 'public', ext: 'tar' }],
    ['/f/:name.tar{.:ext}', '/f/a.tar', { name: 'a' }],
    ['/files/:name.:ext{/:lang}{/raw}', '/files/a.txt/raw', { name: 'a', ext: 'txt', lang: 'raw' }],
    ['/p%q{.:ext}', '/p%25q.b', { ext: 'b' }],
  ])('%s gives %s the params of its fullest form', async (path, url, params) => {
    expect(await ask([path], url)).toEqual([path, params]);
  });

  it.each<[string[], string, string, object]>([
    [['/user-:id', '/user-:id@:host'], '/user-5@x', '/user-:id', { id: '5@x' }],
    [['/us:id', '/user-:id@:host'], '/user-5@x', '/us:id', { id: 'er-5@x' }],
    [
      ['/user-:id/:tab', '/user-:id@:host/:tab'],
      '/user-5@x/posts',
      '/user-:id@:host/:tab',
      { id: '5', host: 'x', tab: 'posts' },
    ],
    [
      ['/user-:id/*path', '/user-:id@:host/:tab'],
      '/user-5@x/posts',
      '/user-:id@:host/:tab',
      { id: '5', host: 'x', tab: 'posts' },
    ],
    [
      ['/user-:id-:tab', '/user-:id@:host'],
      '/user-5@a-x',
      '/user-:id-:tab',
      { id: '5@a', tab: 'x' },
    ],
  ])('%p: %s goes to %s in either order', async (paths, url, path, params) => {
    expect(await ask(paths, url)).toEqual([path, params]);
    await app.close();

    app = await NestFactory.create(EmptyModule, create(), { logger: false });
    expect(await ask(paths.toReversed(), url)).toEqual([path, params]);
  });

  it.each<[string, string, object]>([
    ['/user-5-edit', '/user-:id-:tab', { id: '5', tab: 'edit' }],
    ['/user-5.json', '/user-:id.:ext', { id: '5', ext: 'json' }],
    ['/user-5', '/user-:id', { id: '5' }],
  ])('%s goes to %s, whichever was added first', async (url, path, params) => {
    // Given
    const paths = ['/user-:id', '/user-:id-:tab', '/user-:id.:ext'];

    // When / Then
    expect(await ask(paths, url)).toEqual([path, params]);
  });
});
