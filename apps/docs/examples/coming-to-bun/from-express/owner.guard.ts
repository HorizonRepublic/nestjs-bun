import type { CanActivate } from '@nestjs/common';
import { Injectable } from '@nestjs/common';

@Injectable()
export class OwnerGuard implements CanActivate {
  public canActivate(): boolean {
    return false;
  }
}
