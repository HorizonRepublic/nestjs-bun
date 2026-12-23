import { HttpStatus } from '@nestjs/common';

import { SendFileError } from '../send-file.error.ts';

describe('SendFileError.isDirectory', () => {
  it.each([
    new SendFileError(HttpStatus.NOT_FOUND, 'a folder', SendFileError.directoryCode),
    Object.assign(new Error('of the file system'), { code: 'EISDIR' }),

    // What a stream may be destroyed with
    { code: 'EISDIR' },
  ])('knows %p', (error) => {
    expect(SendFileError.isDirectory(error)).toBe(true);
  });

  it.each([null, undefined, 'EISDIR', new Error('EISDIR'), { code: 'ENOENT' }])(
    'takes %p for something else',
    (error) => {
      expect(SendFileError.isDirectory(error)).toBe(false);
    },
  );
});
