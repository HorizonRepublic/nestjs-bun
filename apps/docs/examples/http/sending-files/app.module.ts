import { Module } from '@nestjs/common';

import { DocumentsController } from './documents.controller.ts';
import { DownloadsController } from './downloads.controller.ts';
import { ExportsController } from './exports.controller.ts';
import { PhotosController } from './photos.controller.ts';
import { ReportsController } from './reports.controller.ts';

@Module({
  controllers: [
    DocumentsController,
    DownloadsController,
    ExportsController,
    PhotosController,
    ReportsController,
  ],
})
export class AppModule {}
