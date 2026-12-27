import { join } from 'node:path';

import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

app.setBaseViewsDir(join(import.meta.dirname, '../views'));
app.setViewEngine('hbs');

await app.listen(3000);
