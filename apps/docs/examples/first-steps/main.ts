import 'reflect-metadata';
import { Controller, Get, Module, Param } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

@Controller('cats')
class CatsController {
  @Get(':name')
  findOne(@Param('name') name: string) {
    return { name, breed: 'Maine Coon' };
  }
}

@Module({ controllers: [CatsController] })
class AppModule {}

const app = await NestFactory.create(AppModule, new BunAdapter());

app.enableShutdownHooks([], { useProcessExit: true });

await app.listen(3000);
