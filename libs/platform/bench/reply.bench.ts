import { MicroBench } from '@repo/micro-bench';

import { BunHttpResponse } from '../src/adapters/bun-http-response.ts';
import { TestingRequest } from '../src/testing/testing-request.ts';

// Every row builds a new BunHttpResponse, as each request does; request.bench.ts measures the request
const request = TestingRequest.create();
const json = { id: '42', q: 'abc' };
const bytes = new Uint8Array(64);

MicroBench.add('new response + JSON', () => {
  const response = new BunHttpResponse(request);

  response.json(json);
  MicroBench.keep(response);
});

MicroBench.add('new response + content type + JSON', () => {
  const response = new BunHttpResponse(request);

  response.setHeader('content-type', 'application/problem+json');
  response.json(json);
  MicroBench.keep(response);
});

MicroBench.add('new response + text', () => {
  const response = new BunHttpResponse(request);

  response.send('ok');
  MicroBench.keep(response);
});

MicroBench.add('new response + bytes', () => {
  const response = new BunHttpResponse(request);

  response.send(bytes);
  MicroBench.keep(response);
});

MicroBench.add('new response + empty', () => {
  const response = new BunHttpResponse(request);

  response.end();
  MicroBench.keep(response);
});

await MicroBench.emit();
