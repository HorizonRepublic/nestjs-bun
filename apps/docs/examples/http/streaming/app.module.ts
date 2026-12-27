import { Module } from '@nestjs/common';

import { AdoptionsController } from './adoptions.controller.ts';
import { AdoptionsService } from './adoptions.service.ts';
import { CatsController } from './cats.controller.ts';
import { ReportsController } from './reports.controller.ts';

@Module({
  controllers: [AdoptionsController, CatsController, ReportsController],
  providers: [AdoptionsService],
})
export class AppModule {}
