import { Injectable } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';

@Injectable()
export class OwnerGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<BunHttpRequest>();

    request.owner = { name: 'Ann' };

    return true;
  }
}
