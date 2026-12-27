import {
  SpanKind,
  SpanStatusCode,
  context,
  propagation,
  trace,
} from '@opentelemetry/api';

import type {
  BunHttpRequest,
  BunHttpResponse,
  NextFunction,
} from '@nestjs-bun/platform';

export const traceRequest = (
  request: BunHttpRequest,
  response: BunHttpResponse,
  next: NextFunction,
) => {
  const caller = propagation.extract(context.active(), request.headers);
  const tracer = trace.getTracer('http');
  const span = tracer.startSpan(
    request.method,
    { kind: SpanKind.SERVER },
    caller,
  );

  response.once('close', () => {
    const route = request.route?.path;

    if (route !== undefined) span.updateName(`${request.method} ${route}`);
    if (response.statusCode >= 500) {
      span.setStatus({ code: SpanStatusCode.ERROR });
    }

    span.setAttribute('http.response.status_code', response.statusCode);
    span.end();
  });

  context.with(trace.setSpan(caller, span), next);
};
