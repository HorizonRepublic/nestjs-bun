import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Controller, Get, Res } from '@nestjs/common';

import type { BunHttpResponse } from '@nestjs-bun/platform';

@Controller('exports')
export class ExportsController {
  // #region export
  @Get('cats')
  async export(@Res() response: BunHttpResponse) {
    const path = join(tmpdir(), `cats-${crypto.randomUUID()}.csv`);

    await Bun.write(path, 'name,breed\nTom,Maine Coon\n');

    response.sendFile(path, async (error) => {
      await unlink(path);

      if (error) response.sendStatus(500);
    });
  }
  // #endregion
}
