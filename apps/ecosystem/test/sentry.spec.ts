import { HttpStatus } from '@nestjs/common';

import { SentryWorker } from './testing/sentry-worker.ts';
import { TestApp } from './testing/test-app.ts';

describe.each(TestApp.adapters)('@sentry/nestjs on %s', (name) => {
  let sut: SentryWorker;
  let origin: string;

  beforeAll(async () => {
    sut = new SentryWorker();
    origin = await sut.start(name);
  });

  afterAll(() => {
    sut.stop();
  });

  it('keeps the user, tag, breadcrumbs and request of errors that happen at once apart', async () => {
    // Given
    const ids = Array.from({ length: SentryWorker.crowd }, (_, index) => `order-${index}`);

    // When
    await Promise.all(ids.map((id) => fetch(`${origin}/orders/${id}`)));

    const events = await sut.takeEvents();

    // Then
    const seen = events.map(({ exception, user, tags, breadcrumbs, request }) => ({
      error: exception.values.at(-1)?.value,
      user: user?.id,
      tag: tags?.['order'],
      breadcrumbs: breadcrumbs?.map(({ message }) => message),
      url: request.url,
    }));

    expect(seen).toBeArrayOfSize(ids.length);

    expect(seen).toEqual(
      expect.arrayContaining(
        ids.map((id) => ({
          error: id,
          user: id,
          tag: id,
          breadcrumbs: [id],
          url: `${origin}/orders/${id}`,
        })),
      ),
    );
  });

  it('tells of the request of an error', async () => {
    // When
    const response = await fetch(`${origin}/orders/7/pay?by=card`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-client': 'shop' },
      body: '{"sum":5}',
    });

    const events = await sut.takeEvents();

    // Then
    expect(response.status).toBe(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(events).toBeArrayOfSize(1);
    expect(events[0]?.user?.id).toBeUndefined();

    expect(events[0]).toMatchObject({
      transaction: 'POST /orders/:id/pay',
      request: {
        method: 'POST',
        url: `${origin}/orders/7/pay?by=card`,
        query_string: 'by=card',
        data: '{"sum":5}',
        headers: { 'x-client': 'shop' },
      },
    });
  });

  it('traces a request once, by its route and in the trace of the caller', async () => {
    // Given
    const trace = '0af7651916cd43dd8448eb211c80319c';
    const parent = 'b7ad6b7169203331';

    // When
    await fetch(`${origin}/orders/7/pay`, {
      method: 'POST',
      headers: { 'sentry-trace': `${trace}-${parent}-1` },
    });

    const spans = await sut.waitForTrace(trace);

    // Then
    expect(spans.filter(({ is_segment: isSegment }) => isSegment)).toMatchObject([
      { name: 'POST /orders/:id/pay', parent_span_id: parent },
    ]);

    expect(spans.map(({ name: span }) => span)).toContain('OrdersController.pay');
  });
});
