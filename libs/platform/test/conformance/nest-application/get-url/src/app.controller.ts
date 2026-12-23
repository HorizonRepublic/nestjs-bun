// Copied from nestjs/nest v12.7.3, integration/nest-application/get-url/src/app.controller.ts. MIT License, see LICENSE.
import { Controller, Get } from '@nestjs/common';
import { AppService } from './app.service.js';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getHello(): string {
    return this.appService.sayHello();
  }
}
