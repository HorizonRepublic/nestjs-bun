import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from '../../first-steps/app.module.ts';

const httpsOptions = {
  key: await Bun.file('secrets/key.pem').text(),
  cert: await Bun.file('secrets/cert.pem').text(),
};

const app = await NestFactory.create(AppModule, new BunAdapter(), {
  httpsOptions,
});

await app.listen(3000);
