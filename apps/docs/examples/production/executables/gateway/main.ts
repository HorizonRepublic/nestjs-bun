import { Controller, Get, Module, Param } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunWsAdapter } from '@nestjs-bun/platform-ws';

@WebSocketGateway({ path: '/cats' })
class CatsGateway {
  @SubscribeMessage('call')
  answer() {
    return { event: 'answer', data: 'Meow' };
  }
}

@Controller('cats')
class CatsController {
  @Get(':name')
  find(@Param('name') name: string) {
    return { name, breed: 'Maine Coon' };
  }
}

@Module({ controllers: [CatsController], providers: [CatsGateway] })
class AppModule {}

const app = await NestFactory.create(AppModule, new BunAdapter());

app.useWebSocketAdapter(new BunWsAdapter(app));
await app.listen(process.env['PORT'] ?? 3000);
