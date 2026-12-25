// Copied from nestjs/nest v12.7.6, integration/send-files/src/non-file.ts. MIT License, see LICENSE.
export class NonFile {
  constructor(private readonly value: string) {}

  pipe() {
    return this.value;
  }
}
