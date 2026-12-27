import { Module } from '@nestjs/common';

import { CatsGateway } from './cats.gateway.ts';

@Module({ providers: [CatsGateway] })
export class AppModule {}
