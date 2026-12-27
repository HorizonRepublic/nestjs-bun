import { Injectable, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';

import type { BunHttpRequest } from '@nestjs-bun/platform';

export interface UserRequest extends BunHttpRequest {
  user: { readonly id: string };
}

// Stands for your own sessions
const sessions = new Map([
  ['Bearer a1b2c3', { id: 'ann' }],
  ['Bearer d4e5f6', { id: 'bob' }],
]);

@Injectable()
export class SignedInGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<UserRequest>();
    const user = sessions.get(request.get('Authorization') ?? '');

    if (user === undefined) throw new UnauthorizedException();

    request.user = user;

    return true;
  }
}
