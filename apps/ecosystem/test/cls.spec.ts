import {
  Catch,
  ConflictException,
  Controller,
  Get,
  Injectable,
  Module,
  Sse,
  UseFilters,
  UseInterceptors,
} from '@nestjs/common';
import type {
  ArgumentsHost,
  ExceptionFilter,
  INestApplication,
  MessageEvent,
} from '@nestjs/common';
import type { AbstractHttpAdapter } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';
import { WsAdapter } from '@nestjs/platform-ws';
import { MessageBody, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

import { ClsInterceptor, ClsModule, ClsService } from 'nestjs-cls';
import type { Observable } from 'rxjs';
import { from, mergeMap } from 'rxjs';

import { BunAdapter } from '@nestjs-bun/platform';
import { BunWsAdapter } from '@nestjs-bun/platform-ws';

import { Crowd } from './testing/crowd.ts';
import { TestApp } from './testing/test-app.ts';
import { UserContext } from './testing/user-context.ts';

interface UserMessage {
  readonly user: string;
}

const crowd = new Crowd();

@Injectable()
class UserService {
  constructor(private readonly cls: ClsService) {}

  public async find(): Promise<string> {
    await crowd.gather();

    return this.cls.get<string>(UserContext.key);
  }
}

@Catch(ConflictException)
class UserFilter implements ExceptionFilter {
  constructor(private readonly cls: ClsService) {}

  public catch(error: ConflictException, host: ArgumentsHost): void {
    host
      .switchToHttp()
      .getResponse<{ status(code: number): { json(body: object): void } }>()
      .status(error.getStatus())
      .json({ user: this.cls.get<string>(UserContext.key) });
  }
}

@Controller()
class UserController {
  constructor(private readonly users: UserService) {}

  @Get('user')
  public async show(): Promise<object> {
    return { user: await this.users.find() };
  }

  @Get('refused')
  @UseFilters(UserFilter)
  public async refuse(): Promise<never> {
    await this.users.find();

    throw new ConflictException();
  }

  @Sse('events')
  public events(): Observable<MessageEvent> {
    return from([1, 2]).pipe(mergeMap(async () => ({ data: await this.users.find() })));
  }
}

@WebSocketGateway({ path: '/users' })
@UseInterceptors(ClsInterceptor)
class UserGateway {
  constructor(private readonly users: UserService) {}

  @SubscribeMessage('who')
  public async who(@MessageBody() { user }: UserMessage): Promise<object> {
    return { event: 'who', data: { asked: user, found: await this.users.find() } };
  }
}

@Module({
  imports: [
    ClsModule.forRoot({
      ...UserContext.options,
      interceptor: {
        setup: (cls, context): void => {
          cls.set(UserContext.key, context.switchToWs().getData<UserMessage>().user);
        },
      },
    }),
  ],
  controllers: [UserController],
  providers: [UserService, UserGateway],
})
class UserModule {}

const platforms: readonly [
  string,
  () => AbstractHttpAdapter,
  (app: INestApplication) => BunWsAdapter | WsAdapter,
][] = [
  [
    'BunAdapter',
    (): AbstractHttpAdapter => new BunAdapter(),
    (app): BunWsAdapter => new BunWsAdapter(app),
  ],
  [
    'NodeAdapter',
    (): AbstractHttpAdapter => new NodeAdapter(),
    (app): WsAdapter => new WsAdapter(app),
  ],
];

describe.each(platforms)('nestjs-cls on %s', (_name, createAdapter, createWsAdapter) => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestApp.start(UserModule, createAdapter(), (created) => {
      created.useWebSocketAdapter(createWsAdapter(created));
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(['/user', '/refused'])('keeps requests at once apart: %s', async (path) => {
    // When
    const answers = await crowd.send(async (index) => {
      const response = await TestApp.get(app, path, { [UserContext.header]: `user ${index}` });

      return response.json();
    });

    // Then
    expect(answers).toEqual(answers.map((_, index) => ({ user: `user ${index}` })));
  });

  it('keeps the context in a stream of events', async () => {
    // When
    const response = await TestApp.get(app, '/events', { [UserContext.header]: 'Ann' });

    // Then
    expect((await response.text()).match(/data: .*/g)).toEqual(['data: Ann', 'data: Ann']);
  });

  it('keeps messages of a gateway at once apart', async () => {
    // Given
    const socket = new WebSocket(`${(await app.getUrl()).replace('http', 'ws')}/users`);
    const answers = new Map<string, PromiseWithResolvers<string>>();

    socket.addEventListener('message', ({ data }) => {
      const answer: { data: { asked: string; found: string } } = JSON.parse(String(data));

      answers.get(answer.data.asked)?.resolve(answer.data.found);
    });

    await new Promise((resolve) => {
      socket.addEventListener('open', resolve);
    });

    // When
    const found = await crowd.send(async (index) => {
      const user = `user ${index}`;
      const answer = Promise.withResolvers<string>();

      answers.set(user, answer);
      socket.send(JSON.stringify({ event: 'who', data: { user } }));

      return answer.promise;
    });

    // Then
    expect(found).toEqual([...answers.keys()]);
    socket.close();
  });
});
