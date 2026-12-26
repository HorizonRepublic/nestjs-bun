import { Controller, Get, Module, Req, Res } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { ConnectedSocket, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

import { BunAdapter, BunHttpRequest, BunHttpResponse, BunHttpServer } from '@nestjs-bun/platform';
import { BunWsAdapter, BunWsClient } from '@nestjs-bun/platform-ws';

import { TestApp } from './testing/test-app.ts';

// Decorators keep the types of parameters, so these have to be there at run time
@Controller()
class PageController {
  @Get()
  public show(@Req() request: BunHttpRequest, @Res() response: BunHttpResponse): void {
    response.send([
      request instanceof BunHttpRequest,
      response instanceof BunHttpResponse,
      request.socket.server instanceof BunHttpServer,
    ]);
  }
}

@WebSocketGateway()
class PageGateway {
  @SubscribeMessage('who')
  public answer(@ConnectedSocket() client: BunWsClient): object {
    return { event: 'who', data: client instanceof BunWsClient };
  }
}

@Module({ controllers: [PageController], providers: [PageGateway] })
class PageModule {}

describe('Classes of the packages', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestApp.start(PageModule, new BunAdapter(), (created) => {
      created.useWebSocketAdapter(new BunWsAdapter(created));
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('can be named where a handler takes the request and the response', async () => {
    expect(await (await fetch(await app.getUrl())).json()).toEqual([true, true, true]);
  });

  it('can be named where a gateway takes its client', async () => {
    // Given
    const socket = new WebSocket((await app.getUrl()).replace('http', 'ws'));

    const answer = new Promise((resolve) => {
      socket.addEventListener('message', ({ data }) => {
        resolve(JSON.parse(String(data)));
      });
    });

    // When
    socket.addEventListener('open', () => {
      socket.send('{"event":"who"}');
    });

    // Then
    expect(await answer).toEqual({ event: 'who', data: true });
    socket.close();
  });
});
