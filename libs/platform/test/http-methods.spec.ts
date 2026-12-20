import type { INestApplication } from '@nestjs/common';
import {
  All,
  Controller,
  Delete,
  Head,
  HttpStatus,
  Options,
  Patch,
  Put,
  Res,
} from '@nestjs/common';

import request from 'supertest';

import type { BunHttpResponse } from '../src/index.ts';
import { TestingApp } from '../src/testing/testing-app.ts';

@Controller('items')
class ItemsController {
  @Put(':id')
  public replace(): string {
    return 'put';
  }

  @Patch(':id')
  public update(): string {
    return 'patch';
  }

  @Delete(':id')
  public remove(): string {
    return 'delete';
  }

  @Options()
  public options(): string {
    return 'options';
  }

  @Head('probe')
  public probe(@Res() response: BunHttpResponse): void {
    response.setHeader('x-probe', 'yes');
    response.sendEmpty();
  }

  @All('any')
  public any(): string {
    return 'any';
  }
}

describe('HTTP methods on BunAdapter', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestingApp.create(ItemsController);
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['put', 'put'],
    ['patch', 'patch'],
    ['delete', 'delete'],
  ] as const)('routes %s requests', async (method, expected) => {
    // When
    const response = await request(app.getHttpServer())[method]('/items/1');

    // Then
    expect(response.text).toBe(expected);
  });

  it('routes OPTIONS requests', async () => {
    // When
    const response = await request(app.getHttpServer()).options('/items');

    // Then
    expect(response.text).toBe('options');
  });

  it('routes HEAD requests to a @Head() handler', async () => {
    // When
    const response = await request(app.getHttpServer()).head('/items/probe');

    // Then
    expect(response.status).toBe(HttpStatus.OK);
    expect(response.headers['x-probe']).toBe('yes');
  });

  it.each(['get', 'post', 'put', 'delete', 'patch', 'options'] as const)(
    'routes %s requests to an @All() handler',
    async (method) => {
      // When
      const response = await request(app.getHttpServer())[method]('/items/any');

      // Then
      expect(response.text).toBe('any');
    },
  );
});
