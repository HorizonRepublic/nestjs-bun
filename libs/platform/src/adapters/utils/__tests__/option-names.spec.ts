import { OptionNames } from '../option-names.ts';

interface DoorOptions {
  width?: number;
  height?: number;
}

describe('OptionNames', () => {
  const sut = new OptionNames<DoorOptions>(
    'Door',
    { width: true, height: true },
    { depth: 'set it on the wall' },
  );

  it('takes the options it knows, and any that is undefined', () => {
    expect(() => {
      sut.assertKnown({ width: 1, height: null, depth: undefined });
    }).not.toThrow();
  });

  it('names an unknown option and those there are', () => {
    expect(() => {
      sut.assertKnown({ widht: 1 });
    }).toThrow('Door has no option "widht"; it takes "width", "height".');
  });

  it('tells what to do instead where it can', () => {
    expect(() => {
      sut.assertKnown({ depth: 1 });
    }).toThrow('Door has no option "depth"; set it on the wall.');
  });

  it.each(['toString', '__proto__', 'constructor'])('does not know "%s"', (name) => {
    expect(() => {
      sut.assertKnown(Object.fromEntries([[name, 1]]));
    }).toThrow(`Door has no option "${name}"; it takes "width", "height".`);
  });

  it('keeps the value out of the message', () => {
    // Given
    let message = '';

    // When
    try {
      sut.assertKnown({ secret: 'abc123' });
    } catch (error) {
      message = String(error);
    }

    // Then
    expect(message).toContain('secret');
    expect(message).not.toContain('abc123');
  });
});
