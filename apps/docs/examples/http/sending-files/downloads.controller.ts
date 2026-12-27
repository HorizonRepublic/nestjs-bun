import { join } from 'node:path';

import { Controller, Get, Param, Res } from '@nestjs/common';

import { create } from 'content-disposition';

import type { BunHttpResponse } from '@nestjs-bun/platform';

const root = join(import.meta.dirname, 'files');

@Controller('downloads')
export class DownloadsController {
  @Get(':name')
  download(@Param('name') name: string, @Res() response: BunHttpResponse) {
    response.sendFile(name, {
      root,
      headers: { 'Content-Disposition': create(`My cat ${name}`) },
    });
  }
}
