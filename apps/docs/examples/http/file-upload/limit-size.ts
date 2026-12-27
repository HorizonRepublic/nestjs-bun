import { PayloadTooLargeException } from '@nestjs/common';

const largest = 1024 ** 3;

export async function* limitSize(parts: AsyncIterable<Uint8Array>) {
  let size = 0;

  for await (const part of parts) {
    size += part.length;
    if (size > largest) throw new PayloadTooLargeException();

    yield part;
  }
}
