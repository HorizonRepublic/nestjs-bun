import {
  StandardSchemaSerializerInterceptor,
  StandardSchemaValidationPipe,
} from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';

import helmet from 'helmet';

import { BunAdapter } from '@nestjs-bun/platform';
import type {
  BunHttpRequest,
  BunHttpResponse,
  NextFunction,
} from '@nestjs-bun/platform';

import { AppModule } from './app.module.ts';

const adapter = new BunAdapter({ trustProxy: 'loopback' });
const app = await NestFactory.create(AppModule, adapter);

app.use(
  (_request: BunHttpRequest, response: BunHttpResponse, next: NextFunction) => {
    response.setHeader('X-Request-Id', crypto.randomUUID());
    next();
  },
);

app.use(helmet());

// #region schemas
const serializer = new StandardSchemaSerializerInterceptor(app.get(Reflector));

app.useGlobalPipes(new StandardSchemaValidationPipe());
app.useGlobalInterceptors(serializer);
// #endregion

await app.listen(3000);
