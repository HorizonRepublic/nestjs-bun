import { createReadStream } from 'node:fs';
import { join } from 'node:path';

import { Controller, Get, StreamableFile } from '@nestjs/common';

@Controller()
export class CatsController {
  @Get('cats')
  findAll() {
    return Array.from({ length: 100 }, (_, id) => ({
      id,
      name: 'Tom',
      breed: 'Maine Coon',
    }));
  }

  @Get('files/cats.csv')
  download() {
    const file = createReadStream(join(import.meta.dirname, 'cats.csv'));

    return new StreamableFile(file, { type: 'text/csv' });
  }
}
