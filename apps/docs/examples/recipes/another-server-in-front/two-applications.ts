import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

@Controller('stats')
class StatsController {
  @Get()
  count() {
    return { cats: 2 };
  }
}

@Module({ controllers: [StatsController] })
class AdminModule {}

// #region create
const adapter = new BunAdapter();
const shop = await NestFactory.create(AppModule, adapter);
const admin = await NestFactory.create(AdminModule, adapter);

shop.setGlobalPrefix('shop');
admin.setGlobalPrefix('admin');

await shop.init();
await admin.listen(3000);
// #endregion
