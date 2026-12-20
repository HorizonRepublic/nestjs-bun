import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { ExampleSettings } from './example-settings.ts';
import { ExampleModule } from './example.module.ts';

const app = await NestFactory.create(ExampleModule, new BunAdapter(), {
  logger: ['error', 'warn'],
});

await app.listen(ExampleSettings.readPort(), ExampleSettings.readHost());

// The first stdout line is the address; the e2e suite reads it to find a port 0 server
process.stdout.write(`${await app.getUrl()}\n`);

process.on('SIGTERM', () => {
  void app.close().then(() => process.exit(0));
});
