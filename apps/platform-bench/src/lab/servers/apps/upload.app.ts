import { Controller, Module, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { NestInterceptor, Type } from '@nestjs/common';

import type { BenchApp } from '../../../ecosystem/types/bench-app.ts';
import type { NestPlatform } from '../../types/target.ts';

interface ReceivedFile {
  readonly originalname: string;
  readonly size: number;
}

// Each platform with the interceptor of its own guide; all keep the file in memory
const loadInterceptor = async (platform: NestPlatform): Promise<Type<NestInterceptor>> => {
  if (platform === 'fastify') {
    return (await import('@nestjs/platform-fastify/multipart')).FileInterceptor('file');
  }

  if (platform === 'node') {
    return (await import('@nestjs/platform-node')).FileInterceptor('file');
  }

  return (await import('@nestjs/platform-express')).FileInterceptor('file');
};

/** One file in a form of `multipart/form-data`. */
export const createApp = async (platform: NestPlatform): Promise<BenchApp> => {
  @Controller()
  class UploadController {
    @Post('upload')
    @UseInterceptors(await loadInterceptor(platform))
    public receive(@UploadedFile() { originalname, size }: ReceivedFile): object {
      return { name: originalname, size };
    }
  }

  @Module({ controllers: [UploadController] })
  class UploadModule {}

  return { module: UploadModule };
};
