import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

import helmet from 'helmet';

import { AppModule } from '../app.module.ts';

const app = await NestFactory.create<NestExpressApplication>(AppModule);

app.set('trust proxy', 'loopback');
app.use(helmet());

await app.listen(3000);
