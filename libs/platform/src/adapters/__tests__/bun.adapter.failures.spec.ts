import { HttpStatus } from '@nestjs/common';

import { Loopback } from '../../testing/loopback.ts';
import { BunAdapter } from '../bun.adapter.ts';

describe('BunAdapter when a handler fails', () => {
  let sut: BunAdapter;
  let failures: unknown[];

  const listen = async (): Promise<string> => {
    await Loopback.listen(sut.getHttpServer());

    return Loopback.buildOrigin(sut.getHttpServer());
  };

  beforeEach(() => {
    failures = [];
    sut = new BunAdapter();
    sut.initHttpServer({});

    sut.setErrorHandler((error, _request, response) => {
      failures.push(error);
      response.statusCode = HttpStatus.BAD_GATEWAY;
      response.end();
    });
  });

  afterEach(async () => {
    await sut.close();
  });

  it('gives a not-found handler that fails after next() to the error handler', async () => {
    // Given
    const failure = new TypeError('not-found handler failed');

    sut.setNotFoundHandler(() => Promise.reject(failure));

    sut.get('/next', (_request, _response, next) => {
      next();
    });

    // When
    const response = await fetch(`${await listen()}/next`);

    // Then
    expect(response.status).toBe(HttpStatus.BAD_GATEWAY);
    expect(failures).toEqual([failure]);
  });

  it('answers when a promise of another library rejects', async () => {
    // Given
    const failure = new TypeError('query failed');

    const foreignPromise = {
      // oxlint-disable-next-line unicorn/no-thenable -- what such a library gives
      then: (_resolve: unknown, reject: (error: unknown) => void): void => {
        reject(failure);
      },
    };

    sut.get('/foreign', () => foreignPromise);

    // When
    const response = await fetch(`${await listen()}/foreign`, {
      signal: AbortSignal.timeout(2000),
    });

    // Then
    expect(response.status).toBe(HttpStatus.BAD_GATEWAY);
    expect(failures).toEqual([failure]);
  });

  it('does not run a route whose body it has refused', async () => {
    // Given
    const handler = jest.fn();

    sut.useBodyParser('json', false);
    sut.post('/items', handler);

    // When
    const response = await fetch(`${await listen()}/items`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"broken":',
    });

    // Then
    expect(response.status).toBe(HttpStatus.BAD_GATEWAY);
    expect(failures).toHaveLength(1);
    expect(handler).not.toHaveBeenCalled();
  });
});
