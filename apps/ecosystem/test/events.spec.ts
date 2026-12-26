import { Controller, Get, HttpStatus, Injectable, Module, NotFoundException } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import {
  CommandBus,
  CommandHandler,
  CqrsModule,
  EventBus,
  EventsHandler,
  QueryBus,
  QueryHandler,
} from '@nestjs/cqrs';
import type { ICommandHandler, IEventHandler, IQueryHandler } from '@nestjs/cqrs';
import { EventEmitter2, EventEmitterModule, OnEvent } from '@nestjs/event-emitter';

import { ClsModule, ClsService } from 'nestjs-cls';

import { Crowd } from './testing/crowd.ts';
import { TestApp } from './testing/test-app.ts';
import { UserContext } from './testing/user-context.ts';

const orderPlaced = 'order.placed';
const crowd = new Crowd();
let shipped: string[] = [];
let allShipped = Promise.withResolvers<void>();

class PlaceOrder {
  constructor(public readonly user: string) {}
}

class OrderShipped {
  constructor(public readonly user: string) {}
}

class FindOrder {
  constructor(public readonly id: string) {}
}

@Injectable()
class OrderListener {
  constructor(private readonly cls: ClsService) {}

  @OnEvent(orderPlaced)
  public async note(): Promise<string> {
    await crowd.gather();

    return this.cls.get<string>(UserContext.key);
  }
}

@CommandHandler(PlaceOrder)
class PlaceOrderHandler implements ICommandHandler<PlaceOrder> {
  constructor(
    private readonly cls: ClsService,
    private readonly events: EventBus,
  ) {}

  public async execute({ user }: PlaceOrder): Promise<string> {
    await crowd.gather();
    this.events.publish(new OrderShipped(user));

    return this.cls.get<string>(UserContext.key);
  }
}

@EventsHandler(OrderShipped)
class OrderShippedHandler implements IEventHandler<OrderShipped> {
  constructor(private readonly cls: ClsService) {}

  public handle({ user }: OrderShipped): void {
    shipped.push(`${user} by ${this.cls.get<string>(UserContext.key)}`);

    if (shipped.length === Crowd.size) allShipped.resolve();
  }
}

@QueryHandler(FindOrder)
class FindOrderHandler implements IQueryHandler<FindOrder> {
  public async execute({ id }: FindOrder): Promise<never> {
    throw new NotFoundException(`no order ${id}`);
  }
}

@Controller()
class OrderController {
  constructor(
    private readonly emitter: EventEmitter2,
    private readonly commands: CommandBus,
    private readonly queries: QueryBus,
    private readonly cls: ClsService,
  ) {}

  @Get('emitted')
  public async emit(): Promise<unknown[]> {
    return this.emitter.emitAsync(orderPlaced);
  }

  @Get('commanded')
  public async command(): Promise<unknown[]> {
    return [await this.commands.execute(new PlaceOrder(this.cls.get<string>(UserContext.key)))];
  }

  @Get('missing')
  public async query(): Promise<unknown> {
    return this.queries.execute(new FindOrder('7'));
  }
}

@Module({
  imports: [
    EventEmitterModule.forRoot(),
    CqrsModule.forRoot(),
    ClsModule.forRoot(UserContext.options),
  ],
  controllers: [OrderController],
  providers: [OrderListener, PlaceOrderHandler, OrderShippedHandler, FindOrderHandler],
})
class OrderModule {}

describe.each(TestApp.adapters)('Events and commands on %s', (_name, createAdapter) => {
  let app: INestApplication;

  const askAtOnce = async (path: string): Promise<unknown[]> =>
    crowd.send(async (index) => {
      const response = await TestApp.get(app, path, { [UserContext.header]: `user ${index}` });

      return response.json();
    });

  beforeAll(async () => {
    app = await TestApp.start(OrderModule, createAdapter());
  });

  beforeEach(() => {
    shipped = [];
    allShipped = Promise.withResolvers();
  });

  afterAll(async () => {
    await app.close();
  });

  it('a listener of @nestjs/event-emitter has the context of its request', async () => {
    // When
    const answers = await askAtOnce('/emitted');

    // Then
    expect(answers).toEqual(answers.map((_, index) => [`user ${index}`]));
  });

  it('handlers of @nestjs/cqrs have the context of their request', async () => {
    // When
    const answers = await askAtOnce('/commanded');

    await allShipped.promise;

    // Then
    expect(answers).toEqual(answers.map((_, index) => [`user ${index}`]));

    expect(new Set(shipped)).toEqual(
      new Set(answers.map((_, index) => `user ${index} by user ${index}`)),
    );
  });

  it('an error of a query handler becomes the answer', async () => {
    // When
    const response = await TestApp.get(app, '/missing');

    // Then
    expect(response.status).toBe(HttpStatus.NOT_FOUND);
    expect(await response.json()).toMatchObject({ message: 'no order 7' });
  });
});
