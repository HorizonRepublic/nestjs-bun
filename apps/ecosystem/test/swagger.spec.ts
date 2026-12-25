import { Controller, Get, HttpStatus, Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import { TestApp } from './testing/test-app.ts';

@Controller()
class CatsController {
  @Get('cats')
  public list(): string[] {
    return [];
  }
}

@Module({ controllers: [CatsController] })
class CatsModule {}

const setUpDocs = (app: INestApplication): void => {
  const config = new DocumentBuilder().setTitle('Cats').build();

  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
};

describe.each(TestApp.adapters)('Swagger on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestApp.start(CatsModule, createAdapter(), setUpDocs);
  });

  afterAll(async () => {
    await app.close();
  });

  it('shows a page whose scripts and styles load', async () => {
    // Given
    const page = await fetch(`${await app.getUrl()}/docs`);
    const links = [...(await page.text()).matchAll(/(?:src|href)="(\.[^"]+)"/g)];

    // When
    const parts = await Promise.all(
      links.map(async ([, link = '']) => {
        const part = await fetch(new URL(link, page.url));

        // To its end, or a server that waits for its answers would not close
        await part.arrayBuffer();

        return part;
      }),
    );

    // Then
    expect(page.status).toBe(HttpStatus.OK);
    const types = parts.map(({ headers }) => headers.get('content-type')?.split(';')[0]);

    expect(types).toContain('text/css');
    expect(types).toContain('text/javascript');
    expect(parts.filter(({ status }) => status !== 200).map(({ url }) => url)).toEqual([]);
  });

  it('shows the page by the name of its file too', async () => {
    // Given
    const url = `${await app.getUrl()}/docs`;

    // When
    const [page, named] = [await fetch(`${url}/`), await fetch(`${url}/index.html`)];

    // Then
    expect(named.status).toBe(HttpStatus.OK);
    expect(await named.text()).toBe(await page.text());
  });

  it('describes the routes', async () => {
    // Given
    const origin = await app.getUrl();

    // When
    const json: unknown = await (await fetch(`${origin}/docs-json`)).json();
    const yaml = await (await fetch(`${origin}/docs-yaml`)).text();

    // Then
    expect(json).toMatchObject({ info: { title: 'Cats' }, paths: { '/cats': { get: {} } } });
    expect(yaml).toContain('/cats:');
  });
});
