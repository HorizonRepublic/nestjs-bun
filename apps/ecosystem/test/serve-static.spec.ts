import { Controller, Get, HttpStatus, Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';

import { TemporaryFolder } from './testing/temporary-folder.ts';
import { TestApp } from './testing/test-app.ts';

const page = '<!doctype html><title>Shop</title>';
const script = 'console.log("shop");';
const folder = await TemporaryFolder.create({ 'index.html': page, 'assets/app.js': script });

@Controller('api')
class ApiController {
  @Get('hello')
  public hello(): object {
    return { hello: 'api' };
  }
}

@Module({
  imports: [ServeStaticModule.forRoot({ rootPath: folder.path, exclude: ['/api/{*rest}'] })],
  controllers: [ApiController],
})
class ShopModule {}

afterAll(async () => {
  await folder[Symbol.asyncDispose]();
});

describe.each(TestApp.adapters)('@nestjs/serve-static on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestApp.start(ShopModule, createAdapter());
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['/', 'text/html', page],
    ['/assets/app.js', 'text/javascript', script],
    ['/orders/7', 'text/html', page], // A route of the page itself
  ])('sends the file for %s', async (path, type, text) => {
    // When
    const response = await TestApp.get(app, path);

    // Then
    expect(response.status).toBe(HttpStatus.OK);
    expect(response.headers.get('content-type')).toContain(type);
    expect(response.headers.get('content-length')).toBe(String(text.length));
    expect(await response.text()).toBe(text);
  });

  it('leaves the routes of the application alone', async () => {
    // When
    const known = await TestApp.get(app, '/api/hello');
    const unknown = await TestApp.get(app, '/api/none');

    // Then
    expect(await known.json()).toEqual({ hello: 'api' });
    expect(unknown.status).toBe(HttpStatus.NOT_FOUND);
    expect(await unknown.json()).toMatchObject({ message: 'Cannot GET /api/none' });
  });

  it('does not send again what the client has', async () => {
    // Given
    const etag = (await TestApp.get(app, '/assets/app.js')).headers.get('etag') ?? '';

    // When
    const response = await TestApp.get(app, '/assets/app.js', { 'if-none-match': etag });

    // Then
    expect(etag).not.toBe('');
    expect(response.status).toBe(HttpStatus.NOT_MODIFIED);
    expect(await response.text()).toBe('');
  });

  it('sends the part that the client asks for', async () => {
    // When
    const response = await TestApp.get(app, '/assets/app.js', { range: 'bytes=0-6' });

    // Then
    expect(response.status).toBe(HttpStatus.PARTIAL_CONTENT);
    expect(response.headers.get('content-range')).toBe(`bytes 0-6/${script.length}`);
    expect(await response.text()).toBe('console');
  });
});
