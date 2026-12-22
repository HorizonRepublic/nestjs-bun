import { connect } from 'node:net';

import type { INestApplication, MessageEvent } from '@nestjs/common';
import { Controller, HttpException, HttpStatus, Sse } from '@nestjs/common';

import { concat, interval, map, mergeMap, NEVER, Observable, of, throwError, timer } from 'rxjs';

import { Loopback } from '../src/testing/loopback.ts';
import { TestingApp } from '../src/testing/testing-app.ts';

let stopped = Promise.withResolvers<string>();

// Tells when nobody listens to a source any more
const watch = (name: string, source: Observable<MessageEvent>): Observable<MessageEvent> =>
  new Observable((subscriber) => {
    const subscription = source.subscribe(subscriber);

    return (): void => {
      subscription.unsubscribe();
      stopped.resolve(name);
    };
  });

@Controller()
class EventsController {
  @Sse('events')
  public send(): Observable<MessageEvent> {
    return of({ data: { a: 1 } }, { type: 'note', id: '9', data: 'two\nlines' });
  }

  @Sse('ticks')
  public tick(): Observable<MessageEvent> {
    return watch('ticks', interval(20).pipe(map((count) => ({ data: String(count) }))));
  }

  @Sse('quiet')
  public wait(): Observable<MessageEvent> {
    return watch('quiet', NEVER);
  }

  @Sse('flood')
  public flood(): Observable<MessageEvent> {
    const part = { data: 'x'.repeat(100_000) };

    return watch('flood', interval(0).pipe(mergeMap(() => of(part, part, part, part))));
  }

  @Sse('refused')
  public refuse(): Observable<MessageEvent> {
    return throwError(() => new HttpException('refused', HttpStatus.CONFLICT));
  }

  @Sse('broken')
  public break(): Observable<MessageEvent> {
    const failure = throwError(() => new RangeError('a secret'));

    return concat(of({ data: 'first' }), timer(5).pipe(mergeMap(() => failure)));
  }
}

describe('@Sse() on BunAdapter', () => {
  let app: INestApplication;
  let port: number;

  beforeEach(async () => {
    stopped = Promise.withResolvers<string>();
    app = await TestingApp.create(EventsController);
    await app.listen(0, Loopback.host);
    port = Number(new URL(await app.getUrl()).port);
  });

  afterEach(async () => {
    await app.close();
  });

  const buildUrl = (path: string): string => `http://${Loopback.host}:${port}${path}`;

  it('sends the events with the headers of a stream', async () => {
    // When
    const sut = await fetch(buildUrl('/events'));

    // Then
    expect(sut.headers.get('content-type')).toBe('text/event-stream');
    expect(sut.headers.get('cache-control')).toContain('no-store');

    expect(await sut.text()).toBe(
      '\nid: 1\ndata: {"a":1}\n\nevent: note\nid: 9\ndata: two\ndata: lines\n\n',
    );
  });

  it('sends each event when it comes, and stops the source when the client leaves', async () => {
    // Given
    const client = new AbortController();
    const { body } = await fetch(buildUrl('/ticks'), { signal: client.signal });
    const decoder = new TextDecoder();
    let text = '';

    // When
    for await (const part of body ?? []) {
      text += decoder.decode(part);

      if (text.includes('data: 1\n')) break;
    }

    client.abort();

    // Then: long before the source would end
    expect(text).toContain('data: 0\n');
    expect(await stopped.promise).toBe('ticks');
  });

  it('answers HEAD without waiting for an event', async () => {
    // When
    const sut = await fetch(buildUrl('/quiet'), { method: 'HEAD' });

    // Then
    expect(sut.headers.get('content-type')).toBe('text/event-stream');
    expect(await stopped.promise).toBe('quiet');
  });

  it('passes an error before the first event to the exception filters', async () => {
    // When
    const sut = await fetch(buildUrl('/refused'));

    // Then
    expect(sut.status).toBe(HttpStatus.CONFLICT);
    expect(await sut.json()).toHaveProperty('message', 'refused');
  });

  it('sends a later error as an event, without its message', async () => {
    // When
    const text = await (await fetch(buildUrl('/broken'))).text();

    // Then
    expect(text).toContain('data: first\n');
    expect(text).toContain('event: error\n');
    expect(text).not.toContain('secret');
  });

  it('drops a client that does not read its events', async () => {
    // Given
    const client = connect(port, Loopback.host);

    client.on('error', () => undefined).pause();

    // When
    client.write('GET /flood HTTP/1.1\r\nHost: x\r\n\r\n');

    // Then
    expect(await stopped.promise).toBe('flood');
    client.destroy();
  });

  // In real time, as only Bun knows when it cuts a connection
  it('keeps a quiet stream open for longer than an idle connection', async () => {
    // Given
    const isClosed = jest.fn();
    const client = connect(port, Loopback.host);

    client.on('close', isClosed).resume();
    client.write('GET /quiet HTTP/1.1\r\nHost: x\r\n\r\n');

    // When
    await Bun.sleep(14_000);

    // Then
    expect(isClosed).not.toHaveBeenCalled();
    client.destroy();
    await stopped.promise;
  }, 20_000);
});
