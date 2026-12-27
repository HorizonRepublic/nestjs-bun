import { Module } from '@nestjs/common';

import { SessionsService } from '../../authentication/sessions.service.ts';
import { UsersGateway } from './users.gateway.ts';

@Module({ providers: [UsersGateway, SessionsService] })
export class AppModule {}
