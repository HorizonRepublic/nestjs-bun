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
  Object.defineProperty({}, '__proto__', { value: at, enumerable: true }),
  Object.assign(new Date(0), { at }),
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
      { id: 1, deletedAt: null },
      { id: 2, deletedAt: at },
    ];

    // Then
    expect(JsonDates.write(list)).toEqual([
      { id: 1, deletedAt: null },
      { id: 2, deletedAt: at.toISOString() },
    ]);
  });

  it('hands back a value itself that has no date', () => {
    // Given
    const plain: readonly unknown[] = [
      { a: 1 },
      [{ a: null }, { a: 1 }],
      { a: { b: [1] } },
      [],
      {},
      [1, 2],
      null,
    ];

    // Then
    for (const value of plain) expect(JsonDates.write(value)).toBe(value);
  });

  it('copies a list that has no iterator', () => {
    // Given
    const list = [{ id: 1 }, { id: 2, at }];

    Object.assign(list[0] ?? {}, { at: null });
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
      Array.from({ length: 5000 }, (_value, index) => [`k${index}`, null]),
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
    expect(checks).toBeWithin(1, 100 * 100);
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

  it('uses the toJSON() that was there before the adapter', async () => {
    // Given
    const native = Object.getOwnPropertyDescriptor(Date.prototype, 'toJSON') ?? {};

    // A mock would look like a method of the engine
    Reflect.defineProperty(Date.prototype, 'toJSON', { ...native, value: () => 'early' });

    const path = '../json-dates.ts?early';

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a second copy of the module
    const early = (await import(path)) as { JsonDates: typeof JsonDates };

    // When
    const text = JSON.stringify(early.JsonDates.write([{ at }]));

    Reflect.defineProperty(Date.prototype, 'toJSON', native);

    // Then
    expect([early.JsonDates === JsonDates, text]).toEqual([false, '[{"at":"early"}]']);
  });

  it('fails for a value that contains itself, as JSON does', () => {
    // Given
    const value: Record<string, unknown> = { at };

    value['self'] = value;

    // Then
    expect(() => JSON.stringify(JsonDates.write(value))).toThrow(TypeError);
  });
});
