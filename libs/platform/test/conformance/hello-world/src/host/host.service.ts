// Copied from nestjs/nest v12.7.6, integration/hello-world/src/host/host.service.ts. MIT License, see LICENSE.
import { Injectable } from '@nestjs/common';

@Injectable()
export class HostService {
  greeting(): string {
    return 'Host Greeting!';
  }
}
