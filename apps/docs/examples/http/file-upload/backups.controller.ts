import { s3 } from 'bun';

import {
  Controller,
  Post,
  Req,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import { limitSize } from './limit-size.ts';

@Controller('backups')
export class BackupsController {
  @Post()
  async save(@Req() request: BunHttpRequest) {
    if (request.body !== undefined) throw new UnsupportedMediaTypeException();

    const id = crypto.randomUUID();

    await s3.write(id, new Response(limitSize(request)));

    return { id };
  }
}
