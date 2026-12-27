import type { Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

export const createApp = async (
  AppModule: Type,
): Promise<NestExpressApplication> => {
  // #region create
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    routeConflictPolicy: { shadow: 'warn' },
  });
  // #endregion

  return app;
};
