import type { Readable } from 'node:stream';

import { HttpModule, HttpService } from '@nestjs/axios';
import {
  BadGatewayException,
  Body,
  Controller,
  Get,
  Headers,
  HttpStatus,
  Module,
  Param,
  Post,
  StreamableFile,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

import type { Observable } from 'rxjs';
import { catchError, map, throwError } from 'rxjs';

import { Crowd } from './testing/crowd.ts';
import { TestApp } from './testing/test-app.ts';

interface UpstreamError {
  readonly response?: { readonly status: number };
}

const userHeader = 'x-user';
const crowd = new Crowd();
const bytes = new Uint8Array(1_000_000).fill(7);
let upstream: Bun.Server<undefined>;

@Controller()
class ProxyController {
  constructor(private readonly http: HttpService) {}

  @Post('orders')
  public order(@Body() body: object, @Headers(userHeader) user: string): Observable<unknown> {
    return this.http
      .post<unknown>('/orders', body, { headers: { [userHeader]: user } })
      .pipe(map(({ data }) => data));
  }

  @Get('broken')
  public break(): Observable<unknown> {
    return this.http
      .get<unknown>('/broken')
      .pipe(
        catchError(({ response }: UpstreamError) =>
          throwError(() => new BadGatewayException(`upstream: ${response?.status}`)),
        ),
      );
  }

  @Get('files/:name')
  public download(@Param('name') name: string): Observable<StreamableFile> {
    return this.http
      .get<Readable>(`/files/${name}`, { responseType: 'stream' })
      .pipe(map(({ data }) => new StreamableFile(data)));
  }
}

@Module({
  imports: [HttpModule.registerAsync({ useFactory: () => ({ baseURL: upstream.url.origin }) })],
  controllers: [ProxyController],
})
class ProxyModule {}

describe.each(TestApp.adapters)('@nestjs/axios on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeAll(async () => {
    upstream = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      routes: {
        '/orders': async (request): Promise<Response> => {
          const order: unknown = await request.json();

          await crowd.gather();

          return Response.json({ order, user: request.headers.get(userHeader) });
        },
        '/broken': new Response('no', { status: HttpStatus.SERVICE_UNAVAILABLE }),
        '/files/:name': (): Response => new Response(bytes),
      },
    });

    app = await TestApp.start(ProxyModule, createAdapter());
  });

  afterAll(async () => {
    await app.close();
    await upstream.stop(true);
  });

  it('passes on bodies and headers of requests at once', async () => {
    // When
    const answers = await crowd.send(async (index) => {
      const response = await TestApp.post(
        app,
        '/orders',
        { index },
        { [userHeader]: `user ${index}` },
      );

      return response.json();
    });

    // Then
    expect(answers).toEqual(
      answers.map((_, index) => ({ order: { index }, user: `user ${index}` })),
    );
  });

  it('tells the status of a failed call', async () => {
    // When
    const response = await TestApp.get(app, '/broken');

    // Then
    expect(response.status).toBe(HttpStatus.BAD_GATEWAY);
    expect(await response.json()).toMatchObject({ message: 'upstream: 503' });
  });

  it('streams a download through', async () => {
    // When
    const response = await TestApp.get(app, '/files/a');

    // Then
    expect(Bun.hash(await response.arrayBuffer())).toBe(Bun.hash(bytes));
  });
});
