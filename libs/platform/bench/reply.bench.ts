import { MicroBench } from '@repo/micro-bench';

import { BunHttpResponse } from '../src/adapters/bun-http-response.ts';

const json = { id: '42', q: 'abc' };
const bytes = new Uint8Array(64);

MicroBench.add('reply: JSON', () => {
  const response = new BunHttpResponse();

  response.sendJson(json);
  MicroBench.keep(response);
});

MicroBench.add('reply: JSON with a content type set', () => {
  const response = new BunHttpResponse();

  response.setHeader('content-type', 'application/problem+json');
  response.sendJson(json);
  MicroBench.keep(response);
});

MicroBench.add('reply: text', () => {
  const response = new BunHttpResponse();

  response.sendText('ok');
  MicroBench.keep(response);
});

MicroBench.add('reply: bytes', () => {
  const response = new BunHttpResponse();

  response.sendBytes(bytes);
  MicroBench.keep(response);
});

MicroBench.add('reply: empty', () => {
  const response = new BunHttpResponse();

  response.sendEmpty();
  MicroBench.keep(response);
});

await MicroBench.emit();
