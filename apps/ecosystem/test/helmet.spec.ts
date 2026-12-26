import { Controller, Get, HttpStatus, Module, Res } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

import helmet from 'helmet';

import { Meeting } from './testing/meeting.ts';
import { TestApp } from './testing/test-app.ts';

interface PageResponse {
  readonly locals: { nonce?: string };
}

let meeting = new Meeting();

@Controller()
class PageController {
  @Get('page')
  public async show(@Res({ passthrough: true }) { locals }: PageResponse): Promise<object> {
    await meeting.join();

    return { nonce: locals.nonce };
  }

  @Get('stream')
  public async *stream(): AsyncGenerator<string> {
    yield 'some ';
    yield 'text';
  }

  @Get('broken')
  public fail(): void {
    throw new TypeError('broken');
  }
}

@Module({ controllers: [PageController] })
class PageModule {}

describe.each(TestApp.adapters)('helmet on %s', (_name, createAdapter) => {
  let app: INestApplication;
  let origin: string;

  beforeAll(async () => {
    app = await TestApp.start(PageModule, createAdapter(), (created) => {
      created.use((_request: object, response: PageResponse, next: () => void) => {
        response.locals.nonce = Bun.randomUUIDv7();
        next();
      });

      created.use(
        helmet({
          contentSecurityPolicy: {
            directives: {
              // The types of helmet know a plain response of Node only
              scriptSrc: [
                (_request, response): string => {
                  const { locals }: PageResponse = Object(response);

                  return `'nonce-${locals.nonce}'`;
                },
              ],
            },
          },
        }),
      );
    });

    origin = await app.getUrl();
  });

  beforeEach(() => {
    meeting = new Meeting();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['/page', HttpStatus.OK],
    ['/stream', HttpStatus.OK],
    ['/broken', HttpStatus.INTERNAL_SERVER_ERROR],
    ['/unknown', HttpStatus.NOT_FOUND],
  ])('sets its headers on %s with %i', async (path, status) => {
    // When
    const response = await fetch(origin + path);

    // Then
    expect(response.status).toBe(status);

    expect(response.headers.toJSON()).toMatchObject({
      'content-security-policy': expect.stringContaining("default-src 'self'"),
      'strict-transport-security': expect.stringContaining('max-age='),
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'SAMEORIGIN',
    });
  });

  it('gives each of the answers that run at once its own policy', async () => {
    // Given
    meeting = new Meeting(20);

    // When
    const responses = await Promise.all(Array.from({ length: 20 }, () => fetch(`${origin}/page`)));

    // Then
    const nonces = await Promise.all(
      responses.map(async (response) => {
        const { nonce } = Object(await response.json());

        expect(response.headers.get('content-security-policy')).toContain(`'nonce-${nonce}'`);

        return nonce;
      }),
    );

    expect(new Set(nonces).size).toBe(20);
  });
});
