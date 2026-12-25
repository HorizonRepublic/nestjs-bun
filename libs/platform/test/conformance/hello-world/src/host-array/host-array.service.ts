// Copied from nestjs/nest v12.7.6, integration/hello-world/src/host-array/host-array.service.ts. MIT License, see LICENSE.
import { Injectable } from '@nestjs/common';

@Injectable()
export class HostArrayService {
  greeting(): string {
    return 'Host Greeting!';
  }
}
