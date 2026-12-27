import { Module } from '@nestjs/common';

import { ChatGateway } from './chat.gateway.ts';
import { ChatRelay } from './chat.relay.ts';

@Module({ providers: [ChatGateway, ChatRelay] })
export class AppModule {}
