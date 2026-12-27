import { Module } from '@nestjs/common';

import { AdoptionsController } from './adoptions.controller.ts';
import { AdoptionsService } from './adoptions.service.ts';

@Module({ controllers: [AdoptionsController], providers: [AdoptionsService] })
export class AppModule {}
