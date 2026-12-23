// Copied from nestjs/nest v12.7.3, integration/route-conflict/src/multi-user/multi-user.module.ts. MIT License, see LICENSE.
import { Module } from '@nestjs/common';
import { UserImagesController } from './user-images.controller.js';
import { UsersController } from './users.controller.js';

@Module({
  controllers: [UsersController, UserImagesController],
})
export class MultiUserModule {}
