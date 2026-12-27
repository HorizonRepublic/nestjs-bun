import { once } from 'node:events';
import { createRequire } from 'node:module';
import { Writable } from 'node:stream';

import { TestingRequest } from '../../../testing/testing-request.ts';
import { PartSearch } from '../part-search.ts';

type Report = (isMatch: boolean, bytes: Buffer | undefined, start: number, end: number) => void;

interface Search {
  readonly matches: number;
  push(chunk: Buffer, position?: number): number;
  destroy(): void;
}

// They come with multer and have no types of their own
const requireBeside = (name: string, from: NodeJS.Require): NodeJS.Require =>
  createRequire(from.resolve(name));

const requireByMulter = requireBeside('multer', createRequire(import.meta.url));

const OriginalSearch: new (boundary: Buffer, report: Report) => Search = requireBeside(
  'busboy',
  requireByMulter,
)('streamsearch');

const createBusboy: (settings: object) => Writable = requireByMulter('busboy');

const boundary = Buffer.from('\r\n--cat');

interface Recorder {
  readonly report: Report;
  read(search: Pick<Search, 'matches'>): unknown;
}

const record = (): Recorder => {
  const parts: string[] = [];
  let part = '';

  return {
    report: (isMatch, bytes, start, end): void => {
      part += bytes?.toString('latin1', start, end) ?? '';

      if (!isMatch) return;

      parts.push(part);
      part = '';
    },
    read: ({ matches }): unknown => ({ matches, parts, rest: part }),
  };
};

const improve = (search: Search): Search => {
  const holder = { _bparser: search };

  PartSearch.improve(holder);

  const { _bparser: improved } = holder;

  return improved;
};

const run = (chunks: readonly Buffer[], improvedAt: number | null): unknown => {
  const recorder = record();
  let search: Search = new OriginalSearch(boundary, recorder.report);

  for (const [index, chunk] of chunks.entries()) {
    if (index === improvedAt) search = improve(search);

    // Bytes that are used again after the call must not change what was kept
    const lent = Buffer.from(chunk);

    expect(search.push(lent, 0)).toBe(chunk.length);
    lent.fill(0);
  }

  const { matches } = search;

  search.destroy();

  return recorder.read({ matches });
};

describe('PartSearch', () => {
  it.each([
    ['two parts', 'a\r\n--catb\r\n--catc'],
    ['parts without a byte', '\r\n--cat\r\n--cat'],
    ['begins of a boundary that is none', 'a\r\n\r\r\n--ca\r\n--car\r\n--cat\r\n--c'],
    ['no boundary', 'only text\r\n--'],
  ])('finds the same as the original in %s, wherever it is cut', (_name, text) => {
    // Given
    const bytes = Buffer.from(text);
    const expected = run([bytes], null);

    for (let first = 1; first < bytes.length; first++) {
      for (let second = first; second < bytes.length; second++) {
        const chunks = [
          bytes.subarray(0, first),
          bytes.subarray(first, second),
          bytes.subarray(second),
        ];

        // When
        const suts = [0, 1, 2].map((improvedAt) => run(chunks, improvedAt));

        // Then
        expect(suts).toEqual([expected, expected, expected]);
      }
    }
  });

  it('takes the place of the search in busboy when a request goes there', async () => {
    // Given
    const body = new FormData();

    body.set('name', 'Tom');

    const request = TestingRequest.wrap(new Request('http://localhost/', { method: 'POST', body }));
    const busboy = createBusboy({ headers: request.headers });
    const fields: unknown[] = [];

    busboy.on('field', (...given: unknown[]) => fields.push(given.slice(0, 2)));

    // When
    const sut: unknown = Reflect.get(request.pipe(busboy), '_bparser');

    await once(busboy, 'close');

    // Then
    expect(sut).toBeInstanceOf(PartSearch);
    expect(fields).toEqual([['name', 'Tom']]);
  });

  it.each([
    ['another stream', new Writable()],
    [
      'a boundary that repeats its first byte',
      { _bparser: new OriginalSearch(Buffer.from('\r\r\n'), () => undefined) },
    ],
    ['a search with other fields', { _bparser: { push: (): void => undefined } }],
    [
      'a search that stops early',
      { _bparser: Object.assign(new OriginalSearch(boundary, () => undefined), { maxMatches: 1 }) },
    ],
  ])('leaves %s alone', (_name, target) => {
    // Given
    const before: unknown = Reflect.get(target, '_bparser');

    // When
    PartSearch.improve(target);

    // Then
    expect(Reflect.get(target, '_bparser')).toBe(before);
  });
});
