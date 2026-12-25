import type { BunHttpResponse } from '../src/index.ts';
import { TestingRequest } from '../src/testing/testing-request.ts';

type Send = (response: BunHttpResponse, text: string) => void;

const large = 100_000;

const kinds: readonly [string, Send][] = [
  ['send()', (response, text): void => void response.send(text)],
  ['send() of bytes', (response, text): void => void response.type('text').send(Buffer.from(text))],
  ['json()', (response, text): void => void response.json({ text })],
  [
    'write()',
    (response, text): void => {
      response.write(text);
      response.end('last');
    },
  ],
];

describe('The seconds a client has to take an answer', () => {
  it.each(
    kinds.flatMap(([name, send]) => [
      [name, 10, 10, send] as const,
      [name, large, 120, send] as const,
    ]),
  )('after %s of %d characters are %d', (_name, size, seconds, send) => {
    // Given
    const limits: number[] = [];

    const { res } = TestingRequest.create(
      undefined,
      {},
      { timeout: (_request, limit) => limits.push(limit) },
    );

    // When
    send(res, 'x'.repeat(size));

    // Then
    expect(limits.at(-1)).toBe(seconds);
  });
});
