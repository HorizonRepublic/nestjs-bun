import { NestFactory } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { FastifyAdapter } from '@nestjs/platform-fastify';

import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';

import { AppModule } from './app.module.ts';

const adapter = new FastifyAdapter({ trustProxy: 'loopback' });

adapter.getInstance().addHook('onRequest', (_request, reply, done) => {
  reply.header('X-Request-Id', crypto.randomUUID());
  done();
});

const app = await NestFactory.create<NestFastifyApplication>(AppModule, adapter);

await app.register(helmet);
await app.register(cookie);
await app.listen(3000);
