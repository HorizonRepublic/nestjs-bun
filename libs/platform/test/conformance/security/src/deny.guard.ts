// Copied from nestjs/nest v12.7.6, integration/security/src/deny.guard.ts. MIT License, see LICENSE.
import { type CanActivate, Injectable, UnauthorizedException } from '@nestjs/common';

@Injectable()
export class DenyGuard implements CanActivate {
  canActivate(): boolean {
    throw new UnauthorizedException();
  }
}
