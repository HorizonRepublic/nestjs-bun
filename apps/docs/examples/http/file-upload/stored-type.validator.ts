import { FileTypeValidator } from '@nestjs/common';

interface StoredFile {
  readonly path: string;
  readonly mimetype: string;
  readonly size: number;
}

export class StoredTypeValidator extends FileTypeValidator {
  override async isValid(file: StoredFile) {
    const start = await Bun.file(file.path).slice(0, 4100).bytes();

    return super.isValid({ ...file, buffer: Buffer.from(start) });
  }
}
