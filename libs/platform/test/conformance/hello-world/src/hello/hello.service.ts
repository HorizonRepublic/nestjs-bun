// Copied from nestjs/nest v12.7.3, integration/hello-world/src/hello/hello.service.ts. MIT License, see LICENSE.
import { Injectable } from '@nestjs/common';

@Injectable()
export class HelloService {
  greeting(): string {
    return 'Hello world!';
  }
}
