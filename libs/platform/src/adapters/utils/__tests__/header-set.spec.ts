import { BunHttpResponse } from '../../bun-http-response.ts';
import { HeaderSet } from '../header-set.ts';

type Step = readonly [method: string, name: string, value?: string | number | readonly string[]];

const add = (set: HeaderSet, name: string, line: string, times: number): HeaderSet | null => {
  let next: HeaderSet | null = null;

  for (let time = 0; time < times; time++) next = set.find(name, line) ?? set.add(name, line);

  return next;
};

const createResponse = (): BunHttpResponse =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- all these answers need of a request
  new BunHttpResponse({ settle: () => undefined, originalMethod: 'GET', headers: {} } as never);

const run = async (steps: readonly Step[]): Promise<object> => {
  const response = createResponse();

  for (const [method, name, value] of steps) {
    if (method === 'remove') response.removeHeader(name);
    else if (method === 'append') response.appendHeader(name, [value ?? ''].flat().map(String));
    else response.setHeader(name, Array.isArray(value) ? [...value] : String(value));
  }

  const read = [response.getHeaderNames().toSorted(), response.getHeader('pragma')];
  const sent = response.takeResult();

  response.json({ a: 1 });

  const { headers, status } = await sent;

  return { read, status, headers: Object.fromEntries(headers), cookies: headers.getSetCookie() };
};

describe('HeaderSet', () => {
  it('keeps a header that comes again and again, but none that comes a few times', () => {
    // When
    const rare = add(HeaderSet.empty, 'vary', 'once', 20);
    const common = add(HeaderSet.empty, 'cache-control', 'always', 200);

    // Then
    expect(rare).toBeNull();
    expect(HeaderSet.empty.find('vary', 'once')).toBeUndefined();
    expect(common?.shared.get('cache-control')).toBe('always');
    expect(HeaderSet.empty.shared.has('cache-control')).toBe(false);
  });

  it.each(['Set-Cookie', 'set-cookie'])('never keeps %s', (name) => {
    expect(add(HeaderSet.empty, name, 'sid=1', 500)).toBeNull();
  });

  it.each(['x-token', 'Authorization', 'ETag', 'Location'])(
    'never keeps %s, which may belong to one client',
    (name) => {
      expect(add(HeaderSet.empty, name, 'secret', 500)).toBeNull();
    },
  );

  it('keeps no long value', () => {
    expect(add(HeaderSet.empty, 'vary', 'a'.repeat(2000), 500)).toBeNull();
  });

  it('keeps any header with a value that the application has fixed, except cookies', () => {
    // When
    HeaderSet.fix('x-api', '2');
    HeaderSet.fix('set-cookie', 'a=1');

    // Then
    expect(add(HeaderSet.empty, 'x-api', '2', 500)?.shared.get('x-api')).toBe('2');
    expect(add(HeaderSet.empty, 'x-api', '3', 500)).toBeNull();
    expect(add(HeaderSet.empty, 'set-cookie', 'a=1', 500)).toBeNull();
  });

  it('keeps nothing of values that differ for each answer, however many come', () => {
    // When
    const kept = Array.from({ length: 300_000 }, (_value, index) =>
      HeaderSet.empty.add('server', String(index)),
    ).filter((set) => set !== null);

    // Then
    expect(kept).toEqual([]);
  });

  it('keeps only a few values of one header', () => {
    // When
    const kept = Array.from({ length: 10 }, (_value, index) =>
      add(HeaderSet.empty, 'allow', String(index), 200),
    ).filter((set) => set !== null);

    // Then
    expect(kept).toHaveLength(4);
  });

  it('gives each answer headers of its own', async () => {
    // Given
    const first = createResponse();
    const second = createResponse();

    // When
    first.json({ a: 1 });
    (await first.takeResult()).headers.set('x-leak', 'secret');
    second.json({ a: 2 });

    // Then
    expect([...(await second.takeResult()).headers]).toEqual([
      ['content-type', 'application/json; charset=utf-8'],
    ]);
  });

  it('takes back a header of an answer that failed', () => {
    // Given
    add(HeaderSet.empty, 'expires', 'yes', 200);

    const response = createResponse();
    const restore = response.saveHeaders();

    // When
    response.setHeader('expires', 'yes');

    const before = response.getHeader('expires');

    restore();

    // Then
    expect([before, response.getHeader('expires')]).toEqual(['yes', undefined]);
  });

  it.each(['text', { a: 1n }])(
    'answers the same with a wrong status, common or not: %p',
    (body) => {
      // Given
      const fail = (value: string): unknown[] => {
        const response = createResponse();
        let error: unknown;

        response.setHeader('x-xss-protection', value);
        response.statusCode = 600;

        try {
          if (typeof body === 'string') response.send(body);
          else response.json(body);
        } catch (caught) {
          error = caught;
        }

        return [error?.constructor, response.getHeader('content-type')];
      };

      const rare = fail('1');

      // When
      add(HeaderSet.empty, 'x-xss-protection', '0', 200);

      // Then
      expect(fail('0')).toEqual(rare);
    },
  );

  it('takes a number as a name, as Node does', () => {
    // Given
    const response = createResponse();

    // When
    Reflect.apply(response.setHeader.bind(response), response, [5, 'x']);

    // Then
    expect(response.getHeader('5')).toBe('x');
  });

  it('changes no answer, whatever is done to its headers', async () => {
    // Given
    const names = ['pragma', 'Pragma', 'server', 'content-type', 'vary', 'set-cookie'];
    const values = ['1', '2', 'text/html', 'application/json'];
    const methods = ['set', 'set', 'set', 'append', 'remove', 'list'];
    let seed = 1;

    const pick = <Item>(items: readonly Item[]): Item => {
      seed = (seed * 48_271) % 2_147_483_647;

      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- never out of its range
      return items[seed % items.length] as Item;
    };

    const sequences = Array.from({ length: 300 }, () =>
      Array.from({ length: 1 + (seed % 5) }, (): Step => {
        const method = pick(methods);

        return method === 'list'
          ? ['set', pick(names), [pick(values), 'z']]
          : [method, pick(names), pick(values)];
      }),
    );

    const before = await Promise.all(sequences.map(run));

    // When: often enough to be common
    for (let round = 0; round < 80; round++) {
      // oxlint-disable-next-line no-await-in-loop -- one round after the other
      await Promise.all(sequences.map(run));
    }

    // Then
    expect(await Promise.all(sequences.map(run))).toEqual(before);
  });
});
