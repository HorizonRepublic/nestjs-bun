import { Controller, Get, HttpStatus, Module, Query, Render } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

import hbs from 'hbs';

import { TemporaryFolder } from './testing/temporary-folder.ts';
import { TestApp } from './testing/test-app.ts';

/** What both adapters add to an application for its views. */
interface ViewApplication extends INestApplication {
  setBaseViewsDir(folder: string): unknown;
  setLocal(name: string, value: string): unknown;
  setViewEngine(engine: string): unknown;
}

const folder = await TemporaryFolder.create({
  'page.hbs': '<p>{{name}}</p>{{> shop}}',
  'page.pug': 'p= name\ninclude shop.pug',
  'shop.pug': 'i= shop',
  'page.eta': '<p><%= it.name %></p><%~ include("./shop", it) %>',
  'shop.eta': '<i><%= it.shop %></i>',
});

hbs.registerPartial('shop', '<i>{{shop}}</i>');

@Controller()
class PageController {
  @Get('page')
  @Render('page')
  public show(@Query('name') name: string): object {
    return { name };
  }

  @Get('missing')
  @Render('none')
  public miss(): object {
    return {};
  }
}

@Module({ controllers: [PageController] })
class PageModule {}

const engines = TestApp.adapters.flatMap(([adapter, createAdapter]) =>
  ['hbs', 'pug', 'eta'].map((engine) => [engine, adapter, createAdapter] as const),
);

// NodeAdapter cannot open eta by its name
const supported = engines.filter(
  ([engine, adapter]) => engine !== 'eta' || adapter === 'BunAdapter',
);

afterAll(async () => {
  await folder[Symbol.asyncDispose]();
});

describe.each(supported)('@Render() with %s on %s', (engine, _adapter, createAdapter) => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestApp.start(PageModule, createAdapter(), (created: ViewApplication) => {
      created.setBaseViewsDir(folder.path);
      created.setLocal('shop', 'Books');
      created.setViewEngine(engine);
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('sends the view with its partial, a local value and escaped data', async () => {
    // When
    const response = await TestApp.get(app, '/page?name=<b>Ann');

    // Then
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(await response.text()).toBe('<p>&lt;b&gt;Ann</p><i>Books</i>');
  });

  it('answers a missing view with an error', async () => {
    expect((await TestApp.get(app, '/missing')).status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
  });
});
