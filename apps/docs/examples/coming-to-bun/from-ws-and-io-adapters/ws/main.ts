import { NestFactory } from '@nestjs/core';
import { WsAdapter } from '@nestjs/platform-ws';

import { AppModule } from '../app.module.ts';

const app = await NestFactory.create(AppModule);

app.useWebSocketAdapter(new WsAdapter(app));

await app.listen(3000);
