import { Module } from '@nestjs/common';

import { CatsService } from '../cats.service.ts';
import { CatsController } from './cats.controller.ts';

@Module({ controllers: [CatsController], providers: [CatsService] })
export class AppModule {}
