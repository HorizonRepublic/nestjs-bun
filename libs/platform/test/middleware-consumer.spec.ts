import type { MiddlewareConsumer, NestModule } from '@nestjs/common';
import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Module,
  Param,
  Post,
  RequestMethod,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import request from 'supertest';

import { BunAdapter } from '../src/adapters/bun.adapter.ts';
import type { BunHttpRequest, BunHttpResponse, NestBunApplication } from '../src/index.ts';
import type { NextFunction } from '../src/types/route.ts';

const handled = jest.fn();

@Controller()
class EchoController {
  @Get('users/:id')
  public find(@Param('id') id: string): unknown {
    handled();

    return { id };
  }

  @Post('echo')
  public echo(@Body() body: unknown): unknown {
    handled();

    return { body };
  }
}

describe('MiddlewareConsumer on BunAdapter', () => {
  let app: NestBunApplication;
  let seen: { url: string; params: unknown }[];

  const save = (incoming: BunHttpRequest, _response: unknown, next: NextFunction): void => {
    seen.push({ url: incoming.originalUrl, params: { ...incoming.params } });
    next();
  };

  const listen = async (
    configure: (consumer: MiddlewareConsumer) => void,
    prefix = '',
  ): Promise<void> => {
    @Module({ controllers: [EchoController] })
    class ConfiguredModule implements NestModule {
      public configure(consumer: MiddlewareConsumer): void {
        configure(consumer);
      }
    }

    app = await NestFactory.create<NestBunApplication>(ConfiguredModule, new BunAdapter(), {
      logger: false,
    });

    app.setGlobalPrefix(prefix);
    await app.init();
  };

  const visit = async (...urls: string[]): Promise<string[]> => {
    await Promise.all(urls.map((url) => request(app.getHttpServer()).get(url)));

    // They may finish in any order
    return seen.map(({ url }) => url).toSorted((one, two) => urls.indexOf(one) - urls.indexOf(two));
  };

  beforeEach(() => {
    seen = [];
    handled.mockReset();
  });

  afterEach(async () => {
    await app.close();
  });

  it('runs for the routes of a controller, however their path is written', async () => {
    // Given
    await listen((consumer) => consumer.apply(save).forRoutes(EchoController));

    // When
    const urls = await visit('/users/7', '/users/7/', '/%75sers/7', '/users/7?a=1', '/cats');

    // Then
    expect(urls).toEqual(['/users/7', '/users/7/', '/%75sers/7', '/users/7?a=1']);
    expect(handled).toHaveBeenCalledTimes(4);
  });

  it('covers the sub-paths of a plain string, but not a longer name', async () => {
    // Given
    await listen((consumer) => consumer.apply(save).forRoutes('users'));

    // When
    const urls = await visit('/users', '/users/7', '/users/7/posts', '/usersonly', '/cats');

    // Then
    expect(urls).toEqual(['/users', '/users/7', '/users/7/posts']);
  });

  it('covers a path without its final "/", as the route answers there too', async () => {
    // Given
    await listen((consumer) => consumer.apply(save).forRoutes('users/:id/'));

    // When / Then
    expect(await visit('/users/7', '/users/7/')).toEqual(['/users/7', '/users/7/']);
  });

  it.each(['files/private/{:name}', 'files/private/'])(
    'lets no spelling of the path %s through to a wildcard route',
    async (path) => {
      // Given
      @Controller('files')
      class FilesController {
        @Get('*path')
        public read(): string {
          return 'a file';
        }
      }

      @Module({ controllers: [FilesController] })
      class FilesModule implements NestModule {
        public configure(consumer: MiddlewareConsumer): void {
          consumer
            .apply((_request: unknown, response: BunHttpResponse) => {
              response.status(HttpStatus.UNAUTHORIZED).end();
            })
            .forRoutes({ path, method: RequestMethod.GET });
        }
      }

      const guarded = await NestFactory.create<NestBunApplication>(FilesModule, new BunAdapter(), {
        logger: false,
      });

      await guarded.init();

      // When
      const statuses = await Promise.all(
        ['/files/private/', '/files/private//', '/files/public'].map(
          async (url) => (await guarded.inject(url)).statusCode,
        ),
      );

      // Then
      expect(statuses).toEqual([HttpStatus.UNAUTHORIZED, HttpStatus.UNAUTHORIZED, HttpStatus.OK]);

      await guarded.close();
    },
  );

  it('never gives middleware the parameters of another one', async () => {
    // Given
    await listen((consumer) =>
      consumer.apply(save).forRoutes({ path: 'users/:other', method: RequestMethod.POST }, '/'),
    );

    // When
    await visit('/users/7');

    // Then
    expect(seen).toEqual([{ url: '/users/7', params: {} }]);
  });

  it('covers only the path itself and its method when given a method', async () => {
    // Given
    await listen((consumer) =>
      consumer
        .apply(save)
        .forRoutes(
          { path: 'users/:id', method: RequestMethod.GET },
          { path: 'cats', method: RequestMethod.POST },
        ),
    );

    // When
    const urls = await visit('/users/7', '/users/7/posts', '/cats');

    // Then
    expect(urls).toEqual(['/users/7']);
  });

  it('covers a global prefix itself and everything below it', async () => {
    // Given
    await listen((consumer) => consumer.apply(save).forRoutes('*'), 'api');

    // When / Then
    expect(await visit('/api', '/api/users/7', '/apis')).toEqual(['/api', '/api/users/7']);
  });

  it('leaves out excluded routes', async () => {
    // Given
    await listen((consumer) => consumer.apply(save).exclude('users/8').forRoutes(EchoController));

    // When / Then
    expect(await visit('/users/7', '/users/8', '/users/8/')).toEqual(['/users/7']);
  });

  it('gives middleware the parameters of its path and the route its own', async () => {
    // Given
    await listen((consumer) =>
      consumer.apply(save).forRoutes({ path: ':kind/:name', method: RequestMethod.GET }),
    );

    // When
    const response = await request(app.getHttpServer()).get('/users/7');

    // Then
    expect(seen).toEqual([{ url: '/users/7', params: { kind: 'users', name: '7' } }]);
    expect(response.body).toEqual({ id: '7' });
  });

  it('sees the parsed body', async () => {
    // Given
    const bodies: unknown[] = [];

    await listen((consumer) =>
      consumer
        .apply((incoming: BunHttpRequest, _response: unknown, next: NextFunction) => {
          bodies.push(incoming.body);
          next();
        })
        .forRoutes(EchoController),
    );

    // When
    await request(app.getHttpServer()).post('/echo').send({ name: 'John' });

    // Then
    expect(bodies).toEqual([{ name: 'John' }]);
  });
});
