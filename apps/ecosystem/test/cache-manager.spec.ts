import { CacheInterceptor, CacheKey, CacheModule } from '@nestjs/cache-manager';
import {
  Controller,
  Get,
  Header,
  HttpStatus,
  Module,
  Param,
  Post,
  ServiceUnavailableException,
  StreamableFile,
  UseInterceptors,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

import { TestApp } from './testing/test-app.ts';

const cacheHeader = 'x-cache';
let calls = 0;

@Controller()
@UseInterceptors(CacheInterceptor)
class CountController {
  @Get('counts/:name')
  @Header('x-own', 'yes')
  public count(@Param('name') name: string): object {
    calls += 1;

    return { name, calls };
  }

  @Post('counts/:name')
  public add(): number {
    calls += 1;

    return calls;
  }

  @Get('file')
  @CacheKey('file')
  public file(): StreamableFile {
    calls += 1;

    return new StreamableFile(Buffer.from(`file ${calls}`));
  }

  @Get('broken')
  public break(): never {
    calls += 1;

    throw new ServiceUnavailableException();
  }
}

@Module({ imports: [CacheModule.register()], controllers: [CountController] })
class CountModule {}

describe.each(TestApp.adapters)('CacheInterceptor on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeEach(async () => {
    calls = 0;
    app = await TestApp.start(CountModule, createAdapter());
  });

  afterEach(async () => {
    await app.close();
  });

  it('answers the second request from the cache, with the same headers', async () => {
    // When
    const answers = [
      await TestApp.get(app, '/counts/a?b=1'),
      await TestApp.get(app, '/counts/a?b=1'),
    ];

    // Then
    expect(answers.map(({ headers }) => headers.get(cacheHeader))).toEqual(['MISS', 'HIT']);
    expect(answers.map(({ headers }) => headers.get('x-own'))).toEqual(['yes', 'yes']);
    expect(answers[1]?.headers.get('content-type')).toContain('application/json');

    const bodies = await Promise.all(answers.map(async (answer) => answer.json()));

    expect(bodies).toEqual([
      { name: 'a', calls: 1 },
      { name: 'a', calls: 1 },
    ]);
  });

  it('tells paths and queries apart', async () => {
    // When
    await TestApp.get(app, '/counts/a');
    await TestApp.get(app, '/counts/b');
    await TestApp.get(app, '/counts/a?b=1');

    // Then
    expect(calls).toBe(3);
  });

  it('keeps neither files, errors nor answers to a POST', async () => {
    // Given
    await (await TestApp.get(app, '/file')).text();
    await TestApp.get(app, '/broken');
    await TestApp.post(app, '/counts/a', {});

    // When
    const file = await TestApp.get(app, '/file');
    const broken = await TestApp.get(app, '/broken');
    const added = await TestApp.post(app, '/counts/a', {});

    // Then
    expect(await file.text()).toBe('file 4');
    expect(broken.status).toBe(HttpStatus.SERVICE_UNAVAILABLE);
    expect(await added.json()).toBe(6);
  });
});
