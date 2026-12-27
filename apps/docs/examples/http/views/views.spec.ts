import { mkdtempDisposable } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import hbs from 'hbs';

import { BunAdapter } from '@nestjs-bun/platform';
import type { NestBunApplication } from '@nestjs-bun/platform';

import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { CatsController } from './src/cats.controller.ts';
import { ViewExamples } from './src/options.ts';
import { SearchController } from './src/search.controller.ts';

@Module({ controllers: [CatsController, SearchController] })
class CatsModule {}

const tom = '<h2>Tom</h2>\n<p>Tom is a Maine Coon.</p>\n';

const start = async (
  configure: (app: NestBunApplication) => void,
): Promise<RunningApp> => {
  const app = await NestFactory.create(CatsModule, new BunAdapter(), {
    logger: false,
    abortOnError: false,
  });

  app.setBaseViewsDir(join(import.meta.dirname, 'views'));
  configure(app);

  return RunningApp.start(app);
};

const read = async (
  app: RunningApp | RunningExample,
  path: string,
): Promise<string> => (await app.fetch(path)).text();

describe('HTTP / Views', () => {
  it('renders a view, with its data escaped', async () => {
    await using app = await RunningExample.start('http/views/src/main.ts');

    const response = await app.fetch('/cats/Tom');

    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await response.text()).toBe(tom);
    expect(await read(app, '/cats/%3Cb%3ETom')).toContain(
      '<h2>&lt;b&gt;Tom</h2>',
    );
  });

  it('puts the view into a layout', async () => {
    await using app = await start((created) => {
      created.setViewEngine('hbs');
      ViewExamples.useLayout(created);
    });

    const page = await read(app, '/cats/Tom');

    expect(page).toContain('<title>Cats</title>');
    expect(page).toContain('<h2>Tom</h2>');
  });

  it('lets a client choose the layout only when it gets the whole query', async () => {
    await using app = await start((created) => {
      created.setViewEngine('hbs');
      ViewExamples.useLayout(created);
    });

    expect(await read(app, '/search/unsafe?name=Tom')).toContain('<title>');
    expect(await read(app, '/search/unsafe?name=Tom&layout=cat')).not.toContain(
      '<title>',
    );
    expect(await read(app, '/search?name=Tom&layout=cat')).toContain('<title>');
  });

  it('takes the engine with options', async () => {
    await using app = await start(ViewExamples.useOptions);

    expect(await read(app, '/cats/Tom')).toBe(tom);
    expect(await read(app, '/search/unsafe?name=Tom')).toContain('Tom is a cat.');
  });

  it('puts a partial of handlebars into a view', async () => {
    await using folder = await mkdtempDisposable(join(tmpdir(), 'views-'));

    await Bun.write(join(folder.path, 'cat.hbs'), '<p>{{> breed}}</p>');

    await using app = await start((created) => {
      hbs.registerPartial('breed', '<b>{{breed}}</b>');
      created.setBaseViewsDir(folder.path);
      created.setViewEngine('hbs');
    });

    expect(await read(app, '/cats/Tom')).toBe('<p><b>Maine Coon</b></p>');
  });

  it('takes nunjucks as a function', async () => {
    await using app = await start(ViewExamples.useNunjucks);

    expect(await read(app, '/cats/Tom')).toBe(tom);
    expect(await read(app, '/cats/%3Cb%3E')).toContain('&lt;b&gt;');
  });

  it('answers 500 without an engine', async () => {
    await using app = await start(() => undefined);

    expect((await app.fetch('/cats/Tom')).status).toBe(500);
  });

  it('refuses the package nunjucks at the start', async () => {
    await expect(
      start((app) => {
        app.setViewEngine('nunjucks');
      }),
    ).rejects.toThrow('nunjucks is not supported');
  });
});
