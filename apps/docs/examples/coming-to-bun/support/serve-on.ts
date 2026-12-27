import type { NestApplicationOptions, Type } from '@nestjs/common';
import { Module } from '@nestjs/common';
import type { AbstractHttpAdapter } from '@nestjs/core';
import { NestFactory } from '@nestjs/core';

import { RunningApp } from '../../support/running-app.ts';

/** Serves one controller on any adapter, so that a spec can compare what the clients get. */
export const serveOn = async (
  adapter: AbstractHttpAdapter,
  controller: Type,
  options: NestApplicationOptions = {},
): Promise<RunningApp> => {
  @Module({ controllers: [controller] })
  class TestModule {}

  return RunningApp.start(
    await NestFactory.create(TestModule, adapter, { logger: false, ...options }),
  );
};
