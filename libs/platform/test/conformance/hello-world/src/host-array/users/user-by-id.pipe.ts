// Copied from nestjs/nest v12.7.6, integration/hello-world/src/host-array/users/user-by-id.pipe.ts. MIT License, see LICENSE.
import { type PipeTransform, Injectable, type ArgumentMetadata } from '@nestjs/common';
import { UsersService } from './users.service.js';

@Injectable()
export class UserByIdPipe implements PipeTransform<string> {
  constructor(private readonly usersService: UsersService) {}

  transform(value: string, metadata: ArgumentMetadata) {
    return this.usersService.findById(value);
  }
}
