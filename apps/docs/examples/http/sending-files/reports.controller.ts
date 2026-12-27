import { createReadStream } from 'node:fs';
import { join } from 'node:path';

import { Controller, Get, StreamableFile } from '@nestjs/common';

@Controller('reports')
export class ReportsController {
  @Get('cats')
  read() {
    const file = createReadStream(join(import.meta.dirname, 'files', 'cats.csv'));

    return new StreamableFile(file, { type: 'text/csv' });
  }
}
