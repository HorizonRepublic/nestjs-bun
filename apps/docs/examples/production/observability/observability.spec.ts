import { NestFactory } from '@nestjs/core';

import { context, propagation, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-base';

import { BunAdapter } from '@nestjs-bun/platform';

import { ExampleProcess } from '../../support/example-process.ts';
import { RunningApp } from '../../support/running-app.ts';
import { CatsModule } from './cats.module.ts';
import { traceRequest } from './trace-request.ts';

const readEnvelope = async (request: Request): Promise<string> => {
  const bytes = new Uint8Array(await request.arrayBuffer());
  const isPacked = request.headers.get('content-encoding') === 'gzip';

  return new TextDecoder().decode(isPacked ? Bun.gunzipSync(bytes) : bytes);
};

const preload = [Bun.fileURLToPath(import.meta.resolve('@sentry/bun/import'))];

describe('Production / Observability', () => {
  it('sends the last traces to Sentry before it ends', async () => {
    const envelopes: string[] = [];

    using sentry = Bun.serve({
      port: 0,
      fetch: async (request) => {
        envelopes.push(await readEnvelope(request));

        return Response.json({});
      },
    });

    await using app = await ExampleProcess.start(
      'production/observability/sentry-main.ts',
      {
        preload,
        env: {
          SENTRY_DSN: `http://public@localhost:${sentry.port}/1`,
          SAMPLE_RATE: '1',
        },
      },
    );

    await app.fetch('/cats/Tom');

    expect(await app.stop()).toBe(0);
    expect(
      envelopes.some(
        (text) =>
          text.includes('{"type":"span"') &&
          text.includes('"name":"GET /cats/:name"'),
      ),
    ).toBeTrue();
  });

  it('tells Sentry of an error by its route', async () => {
    const told = Promise.withResolvers<string>();

    using sentry = Bun.serve({
      port: 0,
      fetch: async (request) => {
        const envelope = await readEnvelope(request);

        if (envelope.includes('run away')) told.resolve(envelope);

        return Response.json({});
      },
    });

    await using app = await ExampleProcess.start(
      'production/observability/sentry-main.ts',
      {
        preload,
        env: { SENTRY_DSN: `http://public@localhost:${sentry.port}/1` },
      },
    );

    const response = await app.fetch('/cats/Tom');

    expect(response.status).toBe(500);
    expect(await told.promise).toContain('"transaction":"GET /cats/:name"');
  });

  it('opens a span for a request, in the trace of the caller', async () => {
    const spans = new InMemorySpanExporter();

    trace.setGlobalTracerProvider(
      new BasicTracerProvider({
        spanProcessors: [new SimpleSpanProcessor(spans)],
      }),
    );

    context.setGlobalContextManager(
      new AsyncLocalStorageContextManager().enable(),
    );
    propagation.setGlobalPropagator({
      inject: () => undefined,
      fields: () => ['traceparent'],
      extract: (parent, carrier, getter) => {
        const [, traceId = '', spanId = ''] = String(
          getter.get(carrier, 'traceparent'),
        ).split('-');

        return trace.setSpanContext(parent, {
          traceId,
          spanId,
          traceFlags: 1,
          isRemote: true,
        });
      },
    });

    const app = await NestFactory.create(CatsModule, new BunAdapter(), {
      logger: false,
    });

    app.use(traceRequest);

    const traceId = '0af7651916cd43dd8448eb211c80319c';

    {
      await using running = await RunningApp.start(app);

      await running.fetch('/cats/Tom', {
        headers: { traceparent: `00-${traceId}-b7ad6b7169203331-01` },
      });
    }

    const [span] = spans.getFinishedSpans();

    expect(span?.name).toBe('GET /cats/:name');
    expect(span?.spanContext().traceId).toBe(traceId);
    expect(span?.attributes).toEqual({ 'http.response.status_code': 200 });
  });
});
