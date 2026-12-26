import {
  Body,
  ConflictException,
  Controller,
  HttpStatus,
  Module,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Idempotent, IdempotencyModule } from '@nestjs/idempotency';

import { TestApp } from './testing/test-app.ts';

interface HeaderResponse {
  setHeader(name: string, value: string): unknown;
}

const keyHeader = 'idempotency-key';
const orderHeader = 'x-order';
let runs = 0;
let arrival = Promise.withResolvers<void>();
let release = Promise.withResolvers<void>();

@Controller('orders')
@Idempotent()
class OrdersController {
  @Post()
  public create(
    @Body() body: object,
    @Res({ passthrough: true }) response: HeaderResponse,
  ): object {
    runs += 1;
    response.setHeader('Location', `/orders/${runs}`);
    response.setHeader(orderHeader, String(runs));

    return { id: runs, body };
  }

  @Post('taken')
  public refuse(): void {
    runs += 1;
    throw new ConflictException(`Taken ${runs}`);
  }

  @Post(':id/pay')
  public async pay(@Param('id') id: string): Promise<object> {
    runs += 1;
    arrival.resolve();
    await release.promise;

    return { id, runs };
  }
}

@Module({
  imports: [IdempotencyModule.forRoot({ replayHeaders: [orderHeader] })],
  controllers: [OrdersController],
})
class OrdersModule {}

const send = (app: INestApplication, path: string, key: string, body = {}): Promise<Response> =>
  TestApp.post(app, path, body, { [keyHeader]: key });

describe.each(TestApp.adapters)('@nestjs/idempotency on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestApp.start(OrdersModule, createAdapter());
  });

  beforeEach(() => {
    runs = 0;
    arrival = Promise.withResolvers();
    release = Promise.withResolvers();
  });

  afterAll(async () => {
    await app.close();
  });

  it('replays an answer with its status, headers and body', async () => {
    // Given
    const first = await send(app, '/orders', 'create', { name: 'tea' });

    // When
    const second = await send(app, '/orders', 'create', { name: 'tea' });

    // Then
    expect(second.status).toBe(HttpStatus.CREATED);
    expect(second.headers.get('location')).toBe('/orders/1');
    expect(second.headers.get(orderHeader)).toBe('1');
    expect(second.headers.get('content-type')).toBe(first.headers.get('content-type'));
    expect(await second.json()).toEqual(await first.json());
    expect(runs).toBe(1);
  });

  it('replays an error of the handler', async () => {
    // Given
    await send(app, '/orders/taken', 'taken');

    // When
    const second = await send(app, '/orders/taken', 'taken');

    // Then
    expect(second.status).toBe(HttpStatus.CONFLICT);
    expect(await second.json()).toMatchObject({ message: 'Taken 1' });
  });

  it('refuses another body with the same key', async () => {
    // Given
    await send(app, '/orders', 'reused', { name: 'tea' });

    // When
    const second = await send(app, '/orders', 'reused', { name: 'milk' });

    // Then
    expect(second.status).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
  });

  it('runs the handler once for two equal requests at once', async () => {
    // Given
    const path = '/orders/7/pay';
    const first = send(app, path, 'pay');

    await arrival.promise;

    // When
    const second = await send(app, path, 'pay');

    release.resolve();

    // Then
    expect(second.status).toBe(HttpStatus.CONFLICT);
    expect(Number(second.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await (await first).json()).toEqual({ id: '7', runs: 1 });
    expect(await (await send(app, path, 'pay')).json()).toEqual({ id: '7', runs: 1 });
  });
});
