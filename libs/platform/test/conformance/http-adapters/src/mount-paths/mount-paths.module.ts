// Copied from nestjs/nest v12.7.6, integration/http-adapters/src/mount-paths/mount-paths.module.ts. MIT License, see LICENSE.
import { Controller, Get, Module } from '@nestjs/common';

@Controller()
class MountPathsController {
  @Get('css/site.css')
  css() {
    return 'css';
  }

  @Get('js/app.js')
  js() {
    return 'js';
  }

  @Get('api/users')
  users() {
    return 'users';
  }
}

@Module({ controllers: [MountPathsController] })
export class MountPathsModule {}
