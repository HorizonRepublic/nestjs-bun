import { join } from 'node:path';

import { Controller, Get, Param, Res } from '@nestjs/common';

import type { BunHttpResponse } from '@nestjs-bun/platform';

const root = join(import.meta.dirname, 'files');

@Controller('photos')
export class PhotosController {
  @Get(':name')
  show(@Param('name') name: string, @Res() response: BunHttpResponse) {
    response.sendFile(name, { root, maxAge: '1d' });
  }
}
