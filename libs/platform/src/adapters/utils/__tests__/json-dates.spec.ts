import { JsonDates } from '../json-dates.ts';

const at = new Date('2026-01-02T03:04:05.678Z');

class OwnDate extends Date {
  public override toJSON(): string {
    return 'own';
  }
}

class OddDate extends Date {
  public override getTime(): number {
    return Number.NaN;
  }
}

class Money {
  public constructor(public readonly amount: number) {}

  public toJSON(): string {
    return `${this.amount} EUR`;
  }
}

class Entity {
  public readonly createdAt = at;
  public readonly deletedAt: Date | null = null;
}

const values: readonly unknown[] = [
  at,
  new Date(0),
  new Date(Number.NaN),
  new Date(-1e14),
  new OwnDate(0),
  Object.assign(new Date(0), { valueOf: () => Number.NaN }),
  Object.assign(new Date(0), { getTime: () => Number.NaN }),
  Object.defineProperty(new Date(0), Symbol.toPrimitive, { value: () => Number.NaN }),
  new OddDate(0),
  Object.assign(new Date(0), { toISOString: () => 'patched' }),
  new Money(3),
  new Entity(),
  [new Entity(), { deletedAt: at }, null, 5],
  [{ at: null }, { at }, { other: at }],
  Object.assign([{ at }], { toJSON: () => 'list' }),
  { at, toJSON: () => 'object' },
  null,
  undefined,
  'text',
  0,
  Number.NaN,
  true,
  Symbol('left out'),
  (): undefined => undefined,
  new Map([['at', at]]),
  Buffer.from('bytes'),
  new Uint8Array([1, 2]),
  Object(5),
  Object.assign(Object.create({ inherited: at }), { own: at }),
  Object.assign(Object.create(null), { at }),
  JSON.parse('{"__proto__":{"at":1},"toString":2}'),
  Array.from({ length: 1 }),
  Object.assign(new Number(5), { at }),
  Object.assign(new String('text'), { at }),
  Object.assign(Object.setPrototypeOf(new String('text'), Object.prototype), { at }),
  Object.defineProperty({}, '__proto__', { value: at, enumerable: true }),
  Object.assign(new Date(0), { at }),
  JSON.rawJSON('12345678901234567890'),
];

describe('JsonDates', () => {
  it('gives the same JSON for whatever an application answers with', () => {
    // Given
    let seed = 7;

    const roll = (count: number): number => {
      seed = (seed * 48_271) % 2_147_483_647;

      return seed % count;
    };

    const build = (depth: number): unknown => {
      const kind = depth > 5 ? 0 : roll(3);

      if (kind === 1) return Array.from({ length: roll(4) }, () => build(depth + 1));

      if (kind === 2) {
        return Object.fromEntries(
          Array.from({ length: roll(5) }, () => ['abcde'.charAt(roll(5)), build(depth + 1)]),
        );
      }

      return values[roll(values.length)];
    };

    // When
    const different = Array.from({ length: 50_000 }, () => build(0)).filter((value) => {
      const before = JSON.stringify(value);

      // What is given must not change either
      return JSON.stringify(JsonDates.write(value)) !== before || JSON.stringify(value) !== before;
    });

    // Then
    expect(different).toEqual([]);
  });

  it('writes the dates of a list, also those the first object does not have', () => {
    // Given
    const list = [
      { id: 1, at, deletedAt: null },
      { id: 2, at, deletedAt: at },
    ];

    // Then
    expect(JsonDates.write(list)).toEqual([
      { id: 1, at: at.toISOString(), deletedAt: null },
      { id: 2, at: at.toISOString(), deletedAt: at.toISOString() },
    ]);
  });

  it('hands back a list itself whose first object has no date', () => {
    // Given
    const plain: readonly unknown[] = [
      [{ a: null }, { a: 1 }],
      [{ a: { b: [1] } }],
      [],
      [1, 2],
      null,
    ];

    // Then
    for (const value of plain) expect(JsonDates.write(value)).toBe(value);
  });

  it('copies a list that has no iterator', () => {
    // Given
    const list = [{ id: 1 }, { id: 2, at }];

    Object.assign(list[0] ?? {}, { at });
    Object.setPrototypeOf(list, null);

    // Then
    expect(JSON.stringify(JsonDates.write(list))).toBe(JSON.stringify(list));
  });

  it('leaves out what an object hides, also when others of the list show it', () => {
    // Given
    const hidden = { value: at, enumerable: false };

    const list = [
      { id: 1, at, inner: { at } },
      Object.defineProperty(
        { id: 2, inner: Object.defineProperty({}, 'at', hidden) },
        'at',
        hidden,
      ),
      Object.defineProperty({ id: 3 }, 'inner', { value: { at }, enumerable: false }),
      Object.defineProperty({ id: 4 }, 'at', { value: Object.create(Date.prototype) }),
      Object.defineProperty({ id: 5 }, 'at', {
        value: Object.assign(new Date(0), {
          toISOString: (): never => {
            throw new TypeError('read');
          },
        }),
      }),
    ];

    // Then
    expect(JSON.stringify(JsonDates.write(list))).toBe(JSON.stringify(list));
  });

  it('looks for few names in a long list, however many the first object has', () => {
    // Given
    const first = Object.fromEntries(
      Array.from({ length: 500 }, (_value, index) => [`k${index}`, index === 0 ? at : null]),
    );

    const rest = Array.from({ length: 100 }, (_value, index) => ({ id: index }));
    const nested = [{ inner: first }, ...rest.map((inner) => ({ inner }))];
    const hasOwn = jest.spyOn(Object, 'hasOwn');

    // When
    JsonDates.write([first, ...rest]);
    JsonDates.write(nested);

    const checks = hasOwn.mock.calls.length;

    hasOwn.mockRestore();

    // Then
    expect(checks).toBeWithin(1, 200 * 70);
  });

  it('asks a list for no more names than a row has', () => {
    // Given
    const wide = Object.fromEntries(
      Array.from({ length: 5000 }, (_value, index) => [`k${index}`, at]),
    );

    const list = [wide];

    // Then
    expect(JsonDates.write(list)).toBe(list);
  });

  it('looks into few properties of an object a client sent', () => {
    // Given
    const isArray = jest.spyOn(Array, 'isArray');
    const value = Object.fromEntries(Array.from({ length: 5000 }, (_value, index) => [index, {}]));

    // When
    JsonDates.write(value);

    const checks = isArray.mock.calls.length;

    isArray.mockRestore();

    // Then
    expect(checks).toBeWithin(1, 100);
  });

  it('leaves alone what lies deep, as a client may nest without an end', () => {
    // Given
    const deep = { at };
    const value = { a: { a: { a: { a: { a: deep } } } } };

    // Then
    expect(JsonDates.write(value)).toHaveProperty('a.a.a.a.a', deep);
    expect(JsonDates.write(value)).not.toHaveProperty('a.a.a.a.a.at', at.toISOString());
  });

  it('gives up soon on objects that lead to each other in many ways', () => {
    // Given
    const isArray = jest.spyOn(Array, 'isArray');
    const value: Record<string, unknown> = { at };

    for (let index = 0; index < 60; index++) value[`self${index}`] = value;

    // When
    JsonDates.write(value);

    const checks = isArray.mock.calls.length;

    isArray.mockRestore();

    // Then
    expect(checks).toBeWithin(1, 10_000);
  });

  it('does not touch the rows of a list whose first one has no date', () => {
    // Given
    const second = Object.defineProperty({}, 'name', {
      enumerable: true,
      get: (): never => {
        throw new TypeError('read');
      },
    });

    const list = [{ id: 1, name: null }, second];

    // Then
    expect(JsonDates.write(list)).toBe(list);
  });

  it('asks no getter that an object hides, as of a relation that is not loaded', () => {
    // Given
    const lazy = {
      get: (): never => {
        throw new TypeError('not loaded');
      },
    };

    const list = [
      {
        at,
        inner: { at },
        boxed: Object.defineProperty(new Number(5), 'lazy', { ...lazy, enumerable: true }),
      },
      Object.defineProperty({ id: 2 }, 'at', lazy),
      Object.defineProperty({ id: 3 }, 'inner', lazy),
      { inner: Object.defineProperty({ id: 4 }, 'at', lazy) },
      { at: Object.defineProperty(new Date(0), 'getTime', lazy) },
      Object.defineProperty({ at }, Symbol('loaded'), { ...lazy, enumerable: true }),
      { at, count: Object.defineProperty(new Number(5), 'lazy', { ...lazy, enumerable: true }) },
    ];

    // Then
    expect(JSON.stringify(JsonDates.write(list))).toBe(JSON.stringify(list));
  });

  it('uses a toJSON() an application gives to all objects', () => {
    // Given
    const value = Object.assign(Object.create(null), { at });

    Reflect.defineProperty(Object.prototype, 'toJSON', { value: () => 'all', configurable: true });

    // When
    const texts = [JSON.stringify(JsonDates.write(value)), JSON.stringify(value)];

    Reflect.deleteProperty(Object.prototype, 'toJSON');

    // Then
    expect(texts[0]).toBe(texts[1] ?? '');
  });

  it.each([
    ['an object without dates', (item: object): unknown => item],
    ['an object with a date', (item: object): unknown => Object.assign(item, { at })],
    ['an object inside another', (item: object): unknown => ({ inner: item, at })],
    [
      'the first object of a list',
      (item: object): unknown => [Object.assign(item, { at }), { at }],
    ],
    ['a later object of a list', (item: object): unknown => [{ at }, item]],
    ['an object inside those of a list', (item: object): unknown => [{ inner: item, at }]],
  ])('asks each getter once in %s', (_case, wrap) => {
    // Given
    let reads = 0;

    const item = Object.defineProperty({}, 'id', {
      enumerable: true,
      get: () => {
        reads += 1;

        return reads;
      },
    });

    // When
    const text = JSON.stringify(JsonDates.write(wrap(item)));

    // Then
    expect(reads).toBe(1);
    expect(text).toContain('"id":1');
  });

  it('reads nothing that JSON does not read', () => {
    // Given
    const parent = Object.defineProperty({}, 'lazy', {
      enumerable: true,
      get: () => {
        throw new TypeError('read');
      },
    });

    const model = Object.assign(Object.create(parent), { at });

    const own = Object.defineProperty({ toJSON: () => 'own' }, 'lazy', {
      enumerable: true,
      get: () => {
        throw new TypeError('read');
      },
    });

    // Then
    expect(JSON.stringify(JsonDates.write(own))).toBe('"own"');
    expect(JSON.stringify(JsonDates.write([model, own]))).toBe(JSON.stringify([model, own]));
    expect(JSON.stringify(JsonDates.write([own, model]))).toBe(JSON.stringify([own, model]));

    const late = [{ lazy: at }, model, own];

    expect(JSON.stringify(JsonDates.write(late))).toBe(JSON.stringify(late));
  });

  it('uses the toJSON() an application gives to all dates', () => {
    // Given
    const patched = jest.spyOn(Date.prototype, 'toJSON').mockReturnValue('everywhere');

    // When
    const text = JSON.stringify(JsonDates.write([{ at }]));

    patched.mockRestore();

    // Then
    expect(text).toBe('[{"at":"everywhere"}]');
  });

  it.each(['toJSON', 'toISOString', 'valueOf', Symbol.toPrimitive])(
    'uses the %p() that was there before the adapter',
    async (name) => {
      // Given
      const native = Object.getOwnPropertyDescriptor(Date.prototype, name) ?? {};

      // A mock would look like a method of the engine
      Reflect.defineProperty(Date.prototype, name, { ...native, value: () => Number.NaN });

      const path = `../json-dates.ts?early-${String(name)}`;

      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a second copy of the module
      const early = (await import(path)) as { JsonDates: typeof JsonDates };

      // When
      const texts = [JSON.stringify(early.JsonDates.write([{ at }])), JSON.stringify([{ at }])];

      Reflect.defineProperty(Date.prototype, name, native);

      // Then
      expect(early.JsonDates === JsonDates).toBe(false);
      expect(texts[0]).toBe(texts[1] ?? '');
    },
  );

  it('fails for a value that contains itself, as JSON does', () => {
    // Given
    const value: Record<string, unknown> = { at };

    value['self'] = value;

    // Then
    expect(() => JSON.stringify(JsonDates.write(value))).toThrow(TypeError);
  });
});
