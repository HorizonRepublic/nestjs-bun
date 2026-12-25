import { MediaType } from '../media-type.ts';

describe('MediaType', () => {
  it.each([
    ['html', 'text/html; charset=utf-8'],
    ['.png', 'image/png'],
    ['ts', 'video/mp2t'],
    ['.TS', 'video/mp2t'],
    ['mts', 'video/mp2t'],
    ['m2t', 'video/mp2t'],
    ['m2ts', 'video/mp2t'],
    ['m4b', 'audio/mp4'],
    ['jxl', 'image/jxl'],
    ['jfif', 'image/jpeg'],
    ['bmp', 'image/bmp'],
    ['wav', 'audio/wav'],
    ['js', 'text/javascript; charset=utf-8'],
    ['none-such', 'application/octet-stream'],
    ['text/css', 'text/css; charset=utf-8'],
  ])('resolves "%s" to %s', (given, expected) => {
    expect(MediaType.resolve(given)).toBe(expected);
  });
});
