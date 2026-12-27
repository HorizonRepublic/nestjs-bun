import { Body, Controller, Get, Header, Module, Param, Post, Query } from '@nestjs/common';

import type { BenchApp } from '../../../ecosystem/types/bench-app.ts';
import { LabContent } from '../../content/lab-content.ts';
import type { LabCat } from '../../types/content.ts';

const list = LabContent.buildList();

@Controller()
class CoreController {
  @Get('text')
  @Header('Content-Type', 'text/plain')
  public text(): string {
    return LabContent.text;
  }

  @Get('json')
  public json(): object {
    return { ...LabContent.greeting };
  }

  @Get('list')
  public list(): LabCat[] {
    return list;
  }

  @Get('users/:id')
  public user(@Param('id') id: string, @Query('q') q: string): object {
    return { id, q };
  }

  @Post('echo')
  public echo(@Body() body: unknown): unknown {
    return body;
  }
}

@Module({ controllers: [CoreController] })
class CoreModule {}

export const app: BenchApp = { module: CoreModule };
