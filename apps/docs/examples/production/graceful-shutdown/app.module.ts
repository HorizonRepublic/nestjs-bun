import { Module } from '@nestjs/common';

import { CatsController } from './cats.controller.ts';
import { CatsRepository } from './cats.repository.ts';
import { HealthModule } from './health.module.ts';

@Module({
  imports: [HealthModule],
  controllers: [CatsController],
  providers: [CatsRepository],
})
export class AppModule {}
