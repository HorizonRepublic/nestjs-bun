import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module.ts';
import { createAdapter, setUp } from './setup.ts';

const app = await NestFactory.create(AppModule, createAdapter());

setUp(app);

await app.listen(3000);
