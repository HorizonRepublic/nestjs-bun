import { JsonDepth } from '../json-depth.ts';

const { most } = JsonDepth;

const nest = (levels: number, inside = ''): string =>
  `${'['.repeat(levels)}${inside}${']'.repeat(levels)}`;

const nestObjects = (levels: number): string => `${'{"a":'.repeat(levels)}1${'}'.repeat(levels)}`;

describe('JsonDepth', () => {
  it.each<[string, string, boolean]>([
    ['the deepest text it takes', nest(most), false],
    ['one level more', nest(most + 1), true],
    ['objects of the deepest text it takes', nestObjects(most), false],
    ['objects of one level more', nestObjects(most + 1), true],
    ['objects and lists in turn', `${'[{"a":'.repeat(most)}1${'}]'.repeat(most)}`, true],
    ['many values beside each other', `[${'[],{},'.repeat(most)}1]`, false],
    ['a deep one behind others', `[${'[],'.repeat(most)}${nest(most)}]`, true],
    ['brackets in a text', `["${'['.repeat(most * 3)}"]`, false],
    [
      'closing brackets in a text, which close nothing',
      nest(most + 1, `"${']'.repeat(most)}"`),
      true,
    ],
    ['a quote in a text', `["\\"", ${nest(most)}]`, true],
    ['a backslash at the end of a text', `["\\\\", ${nest(most)}]`, true],
    ['brackets behind a quote in a text', `["\\"${'['.repeat(most * 3)}"]`, false],
    ['a text without an end', `["${'['.repeat(most * 3)}`, false],
  ])('looks at %s', (_what, text, isExceeded) => {
    expect(JsonDepth.isExceeded(text)).toBe(isExceeded);
  });

  it('looks from where the JSON starts', () => {
    // Given: a quote in what stands before, as the name of a namespace may have one
    const text = `42/a"b,${nest(most + 1)}`;

    // When / Then
    expect(JsonDepth.isExceeded(text, 7)).toBe(true);
  });

  it('knows no more levels than Bun writes as fast as others', () => {
    // Given
    const value: unknown = JSON.parse(nest(most));

    // When
    const start = performance.now();

    JSON.stringify([value, value, value, value]);

    // Then: a hundred times more where it becomes slow
    expect(performance.now() - start).toBeLessThan(50);
  });
});
