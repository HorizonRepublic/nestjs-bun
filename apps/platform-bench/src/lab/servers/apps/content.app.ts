import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';

import { Controller, Get, Module, StreamableFile } from '@nestjs/common';

import type { BenchApp } from '../../../ecosystem/types/bench-app.ts';
import { LabContent } from '../../content/lab-content.ts';
import { LabFiles } from '../lab-files.ts';

@Controller()
class ContentController {
  private readonly largePath = LabFiles.readLargePath();

  @Get('file')
  public file(): StreamableFile {
    return new StreamableFile(createReadStream(this.largePath), {
      length: LabContent.fileSize,
    });
  }

  @Get('stream')
  public stream(): StreamableFile {
    return new StreamableFile(Readable.from(LabContent.streamParts()));
  }
}

@Module({ controllers: [ContentController] })
class ContentModule {}

export const app: BenchApp = { module: ContentModule };
