import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import {
  Controller,
  Post,
  Req,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';

import { limitSize } from './limit-size.ts';

const { UPLOADS = 'uploads' } = process.env;

@Controller('recordings')
export class RecordingsController {
  // #region save
  @Post()
  async save(@Req() request: BunHttpRequest) {
    if (request.body !== undefined) throw new UnsupportedMediaTypeException();

    const id = crypto.randomUUID();
    const path = join(UPLOADS, id);

    try {
      await pipeline(request, limitSize, createWriteStream(path));
    } catch (error) {
      await rm(path, { force: true });
      throw error;
    }

    return { id };
  }
  // #endregion
}
