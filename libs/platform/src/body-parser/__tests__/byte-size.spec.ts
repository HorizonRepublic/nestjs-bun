import { InvalidAdapterOptionError } from '../../errors/invalid-adapter-option.error.ts';
import { ByteSize } from '../byte-size.ts';

describe('ByteSize.parse', () => {
  it.each([
    [0, 0],
    [10, 10],
    [Infinity, Infinity],
    ['10', 10],
    ['100kb', 102_400],
    [' 1.5 MB ', 1_572_864],
    ['1tb', 2 ** 40],
    ['2PB', 2 ** 51],
  ])('reads %j', (size, expected) => {
    expect(ByteSize.parse('limit', size)).toBe(expected);
  });

  it.each([NaN, -1, '', '-1', '1 zb', 'kb', null, {}])('refuses %p', (size) => {
    expect(() => ByteSize.parse('limit', size)).toThrow(InvalidAdapterOptionError);
  });
});
