import { Body, Controller, Get, HttpStatus, Module, Post, Query } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';

import { createZodDto, ZodResponse, ZodSerializerInterceptor, ZodValidationPipe } from 'nestjs-zod';
import { z } from 'zod';

import { TestApp } from './testing/test-app.ts';

class EventDto extends createZodDto(
  z.object({ name: z.string().min(2), at: z.iso.datetime().transform((text) => new Date(text)) }),
) {}

class PageDto extends createZodDto(z.object({ page: z.coerce.number().int().default(1) })) {}

class UserDto extends createZodDto(z.object({ name: z.string() })) {}

const user = { name: 'Ann', password: 'secret' };

@Controller()
class EventController {
  @Post('events')
  public create(@Body() event: EventDto): object {
    return { name: event.name, year: event.at.getUTCFullYear() };
  }

  @Get('events')
  public list(@Query() query: PageDto): object {
    return query;
  }

  @Get('user')
  @ZodResponse({ type: UserDto })
  public show(): UserDto {
    return user;
  }
}

@Module({
  controllers: [EventController],
  providers: [
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_INTERCEPTOR, useClass: ZodSerializerInterceptor },
  ],
})
class EventModule {}

describe.each(TestApp.adapters)('nestjs-zod on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestApp.start(EventModule, createAdapter());
  });

  afterAll(async () => {
    await app.close();
  });

  it('converts a body by the type of the parameter', async () => {
    // When
    const response = await TestApp.post(app, '/events', {
      name: 'Fair',
      at: '2030-01-02T03:04:05Z',
    });

    // Then
    expect(response.status).toBe(HttpStatus.CREATED);
    expect(await response.json()).toEqual({ name: 'Fair', year: 2030 });
  });

  it.each([
    ['?page=3', 3],
    ['', 1],
  ])('converts the query "%s"', async (query, page) => {
    expect(await (await TestApp.get(app, `/events${query}`)).json()).toEqual({ page });
  });

  it('refuses a wrong body and names each field', async () => {
    // When
    const response = await TestApp.post(app, '/events', { name: 'F', at: 'never' });

    // Then
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);

    expect(await response.json()).toMatchObject({
      message: 'Validation failed',
      errors: [{ path: ['name'] }, { path: ['at'] }],
    });
  });

  it('leaves out of the answer what the schema does not name', async () => {
    expect(await (await TestApp.get(app, '/user')).json()).toEqual({ name: 'Ann' });
  });
});
