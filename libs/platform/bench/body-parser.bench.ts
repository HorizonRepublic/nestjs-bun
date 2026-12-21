import { MicroBench } from '@repo/micro-bench';

import { BodyParser } from '../src/body-parser/body-parser.ts';

// A new request per iteration, because Bun builds its Headers object on the first read
const url = 'http://localhost:3000/users/42';
const headers = { accept: 'application/json', 'user-agent': 'bench', host: 'localhost:3000' };
const jsonHeaders = { ...headers, 'content-type': 'application/json' };

MicroBench.add('new Request (GET)', () => {
  MicroBench.keep(new Request(url, { headers }));
});

MicroBench.add('new Request (GET) + has JSON body?', () => {
  MicroBench.keep(BodyParser.hasJsonBody(new Request(url, { headers })));
});

MicroBench.add('new Request (POST)', () => {
  MicroBench.keep(new Request(url, { method: 'POST', headers: jsonHeaders, body: '{}' }));
});

MicroBench.add('new Request (POST) + has JSON body?', () => {
  const request = new Request(url, { method: 'POST', headers: jsonHeaders, body: '{}' });

  MicroBench.keep(BodyParser.hasJsonBody(request));
});

await MicroBench.emit();
