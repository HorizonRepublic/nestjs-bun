import {
  Controller,
  Get,
  Injectable,
  Module,
  Param,
  ParseIntPipe,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { CallHandler, CanActivate, ExecutionContext, NestInterceptor } from '@nestjs/common';

import { map } from 'rxjs';
import type { Observable } from 'rxjs';

import type { BenchApp } from '../../../ecosystem/types/bench-app.ts';

@Injectable()
class KeyGuard implements CanActivate {
  public canActivate(context: ExecutionContext): boolean {
    const request: { headers: Record<string, string> } = context.switchToHttp().getRequest();

    return request.headers['x-key'] === 'bench';
  }
}

@Injectable()
class EnvelopeInterceptor implements NestInterceptor {
  public intercept(_context: ExecutionContext, next: CallHandler): Observable<object> {
    return next.handle().pipe(map((data: unknown) => ({ data })));
  }
}

@Controller()
class EnhancedController {
  @Get('enhanced/:id')
  @UseGuards(KeyGuard)
  @UseInterceptors(EnvelopeInterceptor)
  public show(@Param('id', ParseIntPipe) id: number): object {
    return { id };
  }
}

@Module({ controllers: [EnhancedController] })
class EnhancedModule {}

export const app: BenchApp = { module: EnhancedModule };
