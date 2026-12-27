import { NestFactory } from '@nestjs/core';

import { BunAdapter } from '@nestjs-bun/platform';

import { AppModule } from '../../first-steps/app.module.ts';

// #region options
const httpsOptions = {
  key: await Bun.file('secrets/key.pem').text(),
  cert: await Bun.file('secrets/cert.pem').text(),
  ca: await Bun.file('secrets/clients-ca.pem').text(),
  requestCert: true,
};
// #endregion

const app = await NestFactory.create(AppModule, new BunAdapter(), {
  httpsOptions,
});

await app.listen(3000);
