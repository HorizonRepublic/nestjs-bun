import { MicroBench } from '@repo/micro-bench';

import { JsonBodyParser } from '../src/body-parser/json-body-parser.ts';

// A new request per iteration, because Bun builds its Headers object on the first read
const url = 'http://localhost:3000/users/42';
const headers = { accept: 'application/json', 'user-agent': 'bench', host: 'localhost:3000' };
const text = '{"name":"bench","tags":["a","b","c"],"n":42,"nested":{"ok":true}}';

const jsonHeaders = {
  ...headers,
  'content-type': 'application/json',
  'content-length': String(text.length),
};

const buildPost = (): Request =>
  new Request(url, { method: 'POST', headers: jsonHeaders, body: text });

MicroBench.add('new Request (GET)', () => {
  MicroBench.keep(new Request(url, { headers }));
});

MicroBench.add('new Request (GET) + JsonBodyParser', () => {
  MicroBench.keep(JsonBodyParser.read(new Request(url, { headers })));
});

MicroBench.add('new Request (POST)', () => {
  MicroBench.keep(buildPost());
});

MicroBench.add('new Request (POST) + request.json()', () => buildPost().json());

MicroBench.add('new Request (POST) + JsonBodyParser', () => JsonBodyParser.read(buildPost()));

await MicroBench.emit();
