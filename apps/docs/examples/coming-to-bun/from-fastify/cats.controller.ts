import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Res,
  SerializeOptions,
} from '@nestjs/common';

import { z } from 'zod';

import { BunHttpResponse } from '@nestjs-bun/platform';

import type { Cat } from './cats.service.ts';
import { CatsService } from './cats.service.ts';

const catSchema = z.object({ name: z.string(), breed: z.string() });

@Controller('cats')
export class CatsController {
  public constructor(private readonly cats: CatsService) {}

  @Get(':name')
  @SerializeOptions({ schema: catSchema })
  public findOne(@Param('name') name: string): Cat | undefined {
    return this.cats.findOne(name);
  }

  @Post()
  public create(
    @Body({ schema: catSchema }) cat: Cat,
    @Res({ passthrough: true }) response: BunHttpResponse,
  ): Cat {
    response.cookie('last-cat', cat.name, { httpOnly: true, sameSite: 'lax' });

    return this.cats.create(cat);
  }

  @Get('photos/*path')
  public showPhoto(@Param('path') path: string[]): string {
    return `the photo ${path.join('/')}`;
  }
}
