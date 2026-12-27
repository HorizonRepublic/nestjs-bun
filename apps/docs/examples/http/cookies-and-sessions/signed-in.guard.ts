import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';

@Injectable()
export class SignedInGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const { session } = context.switchToHttp().getRequest<BunHttpRequest>();

    if (session.user === undefined) throw new UnauthorizedException();

    return true;
  }
}
