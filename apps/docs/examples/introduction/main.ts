import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from '../first-steps/app.module.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

await app.listen(3000);
