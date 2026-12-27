import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from '../../first-steps/app.module.ts';

const adapter = new BunAdapter({ idleTimeout: 75_000, maxParamLength: 500 });
const app = await NestFactory.create(AppModule, adapter);

app.useBodyParser('json', { limit: '1mb' });
app.enableShutdownHooks([], { useProcessExit: true });

await app.listen({ port: 3000, host: '127.0.0.1' });
