import { join } from 'node:path';

import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import type { NestBunApplication } from '../../src/index.ts';
import { BunAdapter } from '../../src/index.ts';

@Module({})
class AppModule {}

const app = await NestFactory.create<NestBunApplication>(AppModule, new BunAdapter(), {
  logger: false,
});

app.useStaticAssets(join(import.meta.dir, 'public'));
await app.listen(0, '127.0.0.1');
process.stdout.write(`${await app.getUrl()}\n`);
