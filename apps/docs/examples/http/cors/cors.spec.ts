import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';
import type {
  BunHttpRequest,
  BunHttpResponse,
  NestBunApplication,
} from '@nestjs-bun/platform';

import { AppModule } from '../../first-steps/app.module.ts';
import { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { CorsExamples } from './options.ts';

const page = 'https://app.example.com';
const stranger = 'https://evil.example';
const allowOrigin = 'access-control-allow-origin';

const start = async (
  configure: (app: NestBunApplication) => void,
): Promise<RunningApp> => {
  const app = await NestFactory.create(AppModule, new BunAdapter(), {
    logger: false,
    abortOnError: false,
  });

  configure(app);

  return RunningApp.start(app);
};

const ask = async (
  app: RunningApp | RunningExample,
  origin: string,
  path = '/cats/Tom',
): Promise<Headers> => (await app.fetch(path, { headers: { origin } })).headers;

const preflight = (app: RunningApp): Promise<Response> =>
  app.fetch('/cats/Tom', {
    method: 'OPTIONS',
    headers: {
      origin: page,
      'access-control-request-method': 'PUT',
      'access-control-request-headers': 'content-type',
    },
  });

const refuse = (app: NestBunApplication): void => {
  app.use((_request: BunHttpRequest, response: BunHttpResponse) => {
    response.sendStatus(401);
  });
};

describe('HTTP / CORS', () => {
  it('names the page that may read, whoever asks', async () => {
    await using app = await RunningExample.start('http/cors/main.ts');

    expect((await ask(app, page)).get(allowOrigin)).toBe(page);
    expect((await ask(app, stranger)).get(allowOrigin)).toBe(page);
  });

  it('allows everyone without options, and nobody without the call', async () => {
    await using open = await start((app) => {
      app.enableCors();
    });

    await using closed = await start(() => undefined);

    expect((await ask(open, stranger)).get(allowOrigin)).toBe('*');
    expect((await ask(closed, stranger)).get(allowOrigin)).toBeNull();
  });

  it.each([
    [page, page],
    ['https://pr-7.example.com', 'https://pr-7.example.com'],
    ['https://pr-7.example.com.evil.example', null],
    [stranger, null],
  ])('answers %s from a list with %p', async (origin, allowed) => {
    await using app = await start(CorsExamples.allowSeveral);

    expect((await ask(app, origin)).get(allowOrigin)).toBe(allowed);
  });

  it('allows cookies', async () => {
    await using app = await start(CorsExamples.allowCookies);

    expect((await ask(app, page)).get('access-control-allow-credentials')).toBe(
      'true',
    );
  });

  it('lets every site read with cookies when the origin is true', async () => {
    await using app = await start((created) => {
      created.enableCors({ origin: true, credentials: true });
    });

    const headers = await ask(app, stranger);

    expect(headers.get(allowOrigin)).toBe(stranger);
    expect(headers.get('access-control-allow-credentials')).toBe('true');
  });

  it('answers a preflight with what is allowed', async () => {
    await using app = await start(CorsExamples.limitPreflight);

    const { status, headers } = await preflight(app);

    expect(status).toBe(204);
    expect(headers.get('access-control-allow-methods')).toBe('GET,POST');
    expect(headers.get('access-control-allow-headers')).toBe(
      'Content-Type,Authorization',
    );
    expect(headers.get('access-control-max-age')).toBe('600');
  });

  it('chooses the options for each request', async () => {
    await using app = await start(CorsExamples.choosePerRequest);

    expect((await ask(app, stranger)).get(allowOrigin)).toBe('*');
    expect((await ask(app, stranger, '/admin')).get(allowOrigin)).toBe(page);
  });

  it('is asked in the order of the calls', async () => {
    await using late = await start((app) => {
      refuse(app);
      app.enableCors();
    });

    await using early = await start((app) => {
      app.enableCors();
      refuse(app);
    });

    expect((await preflight(late)).status).toBe(401);
    expect((await preflight(early)).status).toBe(204);
    expect((await ask(early, page)).get(allowOrigin)).toBe('*');
  });

  it('allows nobody when the origin is undefined', async () => {
    await using app = await start((created) => {
      // @ts-expect-error -- as a missing variable of the environment gives it
      created.enableCors({ origin: undefined });
    });

    expect((await ask(app, page)).get(allowOrigin)).toBeNull();
  });

  it('does not match an origin with a slash at its end', async () => {
    await using app = await start((created) => {
      created.enableCors({ origin: [`${page}/`] });
    });

    expect((await ask(app, page)).get(allowOrigin)).toBeNull();
  });

  it('stops the start for an option it does not know', async () => {
    const options = { origins: [page] };

    await expect(
      start((app) => {
        // @ts-expect-error -- as JavaScript allows
        app.enableCors(options);
      }),
    ).rejects.toThrow('enableCors() has no option "origins"');
  });
});
