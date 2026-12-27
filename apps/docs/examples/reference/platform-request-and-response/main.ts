import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { CatsController } from './cats.controller.ts';

@Module({ controllers: [CatsController] })
class AppModule {}

const app = await NestFactory.create(AppModule, new BunAdapter());

await app.listen(3000);
