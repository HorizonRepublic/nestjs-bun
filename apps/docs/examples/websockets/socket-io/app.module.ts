import { Module } from '@nestjs/common';

import { CatsService } from '../../first-steps/cats.service.ts';
import { CatsGateway } from './cats.gateway.ts';

@Module({ providers: [CatsGateway, CatsService] })
export class AppModule {}
