import { MicroBench } from '@repo/micro-bench';

import { BunHttpResponse } from '../src/adapters/bun-http-response.ts';

// Every row builds a new BunHttpResponse, as each request does
const json = { id: '42', q: 'abc' };
const bytes = new Uint8Array(64);

MicroBench.add('new response + JSON', () => {
  const response = new BunHttpResponse();

  response.sendJson(json);
  MicroBench.keep(response);
});

MicroBench.add('new response + content type + JSON', () => {
  const response = new BunHttpResponse();

  response.setHeader('content-type', 'application/problem+json');
  response.sendJson(json);
  MicroBench.keep(response);
});

MicroBench.add('new response + text', () => {
  const response = new BunHttpResponse();

  response.sendText('ok');
  MicroBench.keep(response);
});

MicroBench.add('new response + bytes', () => {
  const response = new BunHttpResponse();

  response.sendBytes(bytes);
  MicroBench.keep(response);
});

MicroBench.add('new response + empty', () => {
  const response = new BunHttpResponse();

  response.sendEmpty();
  MicroBench.keep(response);
});

await MicroBench.emit();
