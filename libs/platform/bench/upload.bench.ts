import { createRequire } from 'node:module';

import { MicroBench } from '@repo/micro-bench';

import { PartSearch } from '../src/adapters/utils/part-search.ts';

interface Search {
  push(chunk: Buffer, position: number): number;
}

/** Where busboy keeps its search. */
const property = '_bparser';

type Report = (isMatch: boolean, bytes: Buffer | undefined, start: number, end: number) => void;

// They come with multer and have no types of their own
const requireBeside = (name: string, from: NodeJS.Require): NodeJS.Require =>
  createRequire(from.resolve(name));

const OriginalSearch: new (boundary: Buffer, report: Report) => Search = requireBeside(
  'busboy',
  requireBeside('multer', createRequire(import.meta.url)),
)('streamsearch');

const chunkSize = 2 ** 16;
const boundary = Buffer.from('\r\n------WebKitFormBoundary7MA4YWxkTrZu0gW');
const head = '\r\nContent-Disposition: form-data; name="name"\r\n\r\n';

const split = (bytes: Buffer): readonly Buffer[] =>
  Array.from({ length: Math.ceil(bytes.length / chunkSize) }, (_, index) =>
    bytes.subarray(index * chunkSize, (index + 1) * chunkSize),
  );

// Repeated bytes would suit one of the two searches by chance
const file = Buffer.from(crypto.getRandomValues(new Uint8Array(chunkSize)));

const bodies = {
  'a file of 256 KB': split(Buffer.concat([file, file, file, file, boundary])),
  '200 small fields': split(Buffer.from(`${head}Tom${boundary.toString()}`.repeat(200))),
};

const read = (chunks: readonly Buffer[], isImproved: boolean): void => {
  let found = 0;

  const target = {
    [property]: new OriginalSearch(boundary, (isMatch) => {
      if (isMatch) found++;
    }),
  };

  if (isImproved) PartSearch.improve(target);

  for (const chunk of chunks) target[property].push(chunk, 0);

  MicroBench.keep(found);
};

for (const [name, chunks] of Object.entries(bodies)) {
  MicroBench.add(`search of busboy, ${name}`, () => {
    read(chunks, false);
  });

  MicroBench.add(`PartSearch, ${name}`, () => {
    read(chunks, true);
  });
}

await MicroBench.emit();
