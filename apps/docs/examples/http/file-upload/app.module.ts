import { Module } from '@nestjs/common';

import { BackupsController } from './backups.controller.ts';
import { ClipsController } from './clips.controller.ts';
import { PhotosController } from './photos.controller.ts';
import { PortraitsController } from './portraits.controller.ts';
import { RecordingsController } from './recordings.controller.ts';
import { VideosController } from './videos.controller.ts';

@Module({
  controllers: [
    BackupsController,
    ClipsController,
    PhotosController,
    PortraitsController,
    RecordingsController,
    VideosController,
  ],
})
export class AppModule {}
