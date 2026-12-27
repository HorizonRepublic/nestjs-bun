import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from '../../first-steps/app.module.ts';

const app = await NestFactory.create(AppModule, new BunAdapter());

app.enableCors({ origin: 'https://app.example.com' });

await app.listen(3000);
