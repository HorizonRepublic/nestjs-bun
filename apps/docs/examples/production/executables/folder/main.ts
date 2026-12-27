import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

const folder = join(import.meta.dirname, 'public');

@Controller('cats/:name')
class CatsController {
  @Get()
  readPage() {
    return { page: readFileSync(join(folder, 'index.html'), 'utf8') };
  }
}

@Module({ controllers: [CatsController] })
class AppModule {}

const app = await NestFactory.create(AppModule, new BunAdapter());

app.useStaticAssets(folder, { prefix: '/assets' });
await app.listen(process.env['PORT'] ?? 3000);
