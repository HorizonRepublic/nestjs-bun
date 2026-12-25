// Copied from nestjs/nest v12.7.6, integration/nest-application/get-url/src/app.service.ts. MIT License, see LICENSE.
import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  sayHello(): string {
    return 'Hello World!';
  }
}
