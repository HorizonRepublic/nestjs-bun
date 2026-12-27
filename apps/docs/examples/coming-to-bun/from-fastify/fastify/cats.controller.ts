import { Body, Controller, Get, Param, Post, Res } from '@nestjs/common';
import { RouteSchema } from '@nestjs/platform-fastify';

import type { FastifyReply } from 'fastify';

import type { Cat } from '../cats.service.ts';
import { CatsService } from '../cats.service.ts';

const catSchema = {
  type: 'object',
  required: ['name', 'breed'],
  properties: { name: { type: 'string' }, breed: { type: 'string' } },
};

@Controller('cats')
export class CatsController {
  public constructor(private readonly cats: CatsService) {}

  @Get(':name')
  @RouteSchema({ response: { 200: catSchema } })
  public findOne(@Param('name') name: string): Cat | undefined {
    return this.cats.findOne(name);
  }

  @Post()
  @RouteSchema({ body: catSchema })
  public create(
    @Body() cat: Cat,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Cat {
    reply.setCookie('last-cat', cat.name, { httpOnly: true, path: '/' });

    return this.cats.create(cat);
  }

  @Get('photos/*')
  public showPhoto(@Param('*') path: string): string {
    return `the photo ${path}`;
  }
}
