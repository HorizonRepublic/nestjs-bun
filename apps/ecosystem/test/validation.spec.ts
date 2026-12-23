import { Body, Controller, HttpStatus, Module, Post, ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

import { IsInt, IsString } from 'class-validator';

import { TestApp } from './testing/test-app.ts';

class CreateCatDto {
  @IsString()
  public name!: string;

  @IsInt()
  public age!: number;
}

@Controller()
class CatsController {
  @Post('cats')
  public create(@Body() cat: CreateCatDto): object {
    return { isDto: cat instanceof CreateCatDto, name: cat.name };
  }
}

@Module({ controllers: [CatsController] })
class CatsModule {}

describe.each(TestApp.adapters)('ValidationPipe on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestApp.start(CatsModule, createAdapter(), (created) => {
      created.useGlobalPipes(new ValidationPipe({ transform: true }));
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('gives the handler an instance of the class', async () => {
    // When
    const response = await TestApp.post(app, '/cats', { name: 'Tom', age: 1 });

    // Then
    expect(response.status).toBe(HttpStatus.CREATED);
    expect(await response.json()).toEqual({ isDto: true, name: 'Tom' });
  });

  it('tells what is wrong with a body', async () => {
    // When
    const response = await TestApp.post(app, '/cats', { name: 1 });

    // Then
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);

    expect(await response.json()).toMatchObject({
      message: ['name must be a string', 'age must be an integer number'],
    });
  });
});
