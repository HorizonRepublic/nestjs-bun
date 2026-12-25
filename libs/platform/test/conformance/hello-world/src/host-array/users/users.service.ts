// Copied from nestjs/nest v12.7.6, integration/hello-world/src/host-array/users/users.service.ts. MIT License, see LICENSE.
import { Injectable } from '@nestjs/common';

@Injectable()
export class UsersService {
  findById(id: string) {
    return { id, host: true };
  }
}
