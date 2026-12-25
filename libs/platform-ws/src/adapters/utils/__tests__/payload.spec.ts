import { Payload } from '../payload.ts';

describe('Payload', () => {
  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a function', (): void => undefined],
    ['an object whose toJSON() gives nothing', { toJSON: (): undefined => undefined }],
  ])('writes %s as an empty message', (_kind, value: unknown) => {
    // Given
    const message = Object(value) === value ? Object(value) : value;

    // Then
    expect(Payload.measure(Payload.encode(message))).toBe(0);
    expect(Payload.encode(message, false)).toBe('');
  });

  it('writes an event as JSON, as bytes when told so', () => {
    // Given
    const event = { event: 'a', data: 1 };

    // Then
    expect(Payload.encode(event)).toBe('{"event":"a","data":1}');
    expect(Payload.encode(event, true)).toEqual(Buffer.from('{"event":"a","data":1}'));
  });
});
