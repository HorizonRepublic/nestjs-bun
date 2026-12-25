// Copied from nestjs/nest v12.7.6, integration/hello-world/src/hello/hello.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { HelloController } from './hello.controller.js';
import { HelloService } from './hello.service.js';
import { UsersService } from './users/users.service.js';

@Module({
  controllers: [HelloController],
  providers: [HelloService, UsersService],
})
export class HelloModule {}
