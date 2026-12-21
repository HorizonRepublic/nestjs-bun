import { MicroBench } from '@repo/micro-bench';
import { parse as parseFastQuery } from 'fast-querystring';
import { parse as parseQs } from 'qs';

import { QueryString } from '../src/adapters/utils/query.ts';

// Ours against URLSearchParams, platform-node's parser, and qs as a custom querystringParser
const inputs = {
  'q=abc': 'q=abc',
  'q=abc&page=2': 'q=abc&page=2',
  'a=1&a=2&a=3': 'a=1&a=2&a=3',
  encoded: 'q=caf%C3%A9&name=John+Doe',
  '10 params': 'a=1&b=2&c=3&d=4&e=5&f=6&g=7&h=8&i=9&j=10',
};

const parsers = {
  'URLSearchParams + fromEntries': (input: string): unknown =>
    Object.fromEntries(new URLSearchParams(input)),
  'fast-querystring (platform-node)': (input: string): unknown => parseFastQuery(input),
  QueryString: (input: string): unknown => QueryString.parse(input),
  'qs (as querystringParser)': (input: string): unknown => parseQs(input),
};

for (const [inputName, input] of Object.entries(inputs)) {
  for (const [parserName, parse] of Object.entries(parsers)) {
    MicroBench.add(`${inputName}: ${parserName}`, () => {
      MicroBench.keep(parse(input));
    });
  }
}

await MicroBench.emit();
