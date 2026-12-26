import { Controller, Get, Injectable, ParseIntPipe, UseGuards } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { WsResponse } from '@nestjs/websockets';

import { Observable, Subject, from } from 'rxjs';

import type { BunWsClient } from '../src/index.ts';
import { TestingClient } from '../src/testing/testing-client.ts';
import { TestingGateways } from '../src/testing/testing-gateways.ts';

const endless = new Subject<WsResponse<number>>();

@Injectable()
class MemberGuard implements CanActivate {
  public canActivate(context: ExecutionContext): boolean {
    return context.switchToWs().getClient<BunWsClient>().data['isMember'] === true;
  }
}

@WebSocketGateway()
class ChatGateway {
  @SubscribeMessage('echo')
  public echo(@MessageBody() data: unknown): WsResponse<unknown> {
    return { event: 'echo', data };
  }

  @SubscribeMessage('later')
  public async answerLater(@MessageBody('id') id: number): Promise<WsResponse<number>> {
    await Bun.sleep(1);

    return { event: 'later', data: id };
  }

  @SubscribeMessage('count')
  public count(): Observable<WsResponse<number>> {
    return from([1, 2, 3].map((data) => ({ event: 'count', data })));
  }

  @SubscribeMessage('endless')
  public watch(): Observable<WsResponse<number>> {
    return endless;
  }

  @SubscribeMessage('broken')
  public watchBroken(): Observable<WsResponse<number>> {
    return new Observable(() => () => {
      throw new TypeError('no way to stop');
    });
  }

  @SubscribeMessage('silent')
  public stayQuiet(): void {}

  @SubscribeMessage('circular')
  public answerCircular(): unknown {
    const data: Record<string, unknown> = {};

    data['self'] = data;

    return { event: 'circular', data };
  }

  @SubscribeMessage('circularStream')
  public streamCircular(): Observable<unknown> {
    return from([this.answerCircular(), { event: 'after' }]);
  }

  @SubscribeMessage('crashes')
  public crash(): never {
    throw new TypeError('secret of the database');
  }

  @SubscribeMessage('number')
  public parse(@MessageBody(ParseIntPipe) data: number): WsResponse<number> {
    return { event: 'number', data };
  }

  @SubscribeMessage('join')
  public join(@ConnectedSocket() client: BunWsClient): void {
    client.data['isMember'] = true;
  }

  @UseGuards(MemberGuard)
  @SubscribeMessage('members')
  public greetMember(): WsResponse<string> {
    return { event: 'members', data: 'hi' };
  }
}

@WebSocketGateway()
class SecondGateway {
  @SubscribeMessage('second')
  public answer(): WsResponse<string> {
    return { event: 'second', data: 'here' };
  }
}

@WebSocketGateway({ path: 'news/' })
class NewsGateway {
  @SubscribeMessage('echo')
  public answer(): WsResponse<string> {
    return { event: 'echo', data: 'news' };
  }
}

@Controller()
class PageController {
  @Get('news')
  public read(): string {
    return 'a page';
  }
}

describe('Gateways on BunWsAdapter', () => {
  let sut: TestingGateways;
  let client: TestingClient;

  beforeAll(async () => {
    sut = await TestingGateways.start({
      controllers: [PageController],
      providers: [ChatGateway, SecondGateway, NewsGateway],
    });
  });

  afterAll(async () => {
    await sut.app.close();
  });

  beforeEach(async () => {
    client = await TestingClient.open(sut.buildUrl());
  });

  afterEach(() => {
    client.socket.close();
  });

  it.each([
    ['echo', { a: [1] }, { event: 'echo', data: { a: [1] } }],
    ['later', { id: 7 }, { event: 'later', data: 7 }],
    ['number', '12', { event: 'number', data: 12 }],
    ['second', undefined, { event: 'second', data: 'here' }],
  ])('answers %s', async (event, data, expected) => {
    // When
    client.send(event, data);

    // Then
    expect(await client.take(1)).toEqual([expected]);
  });

  it('sends each value of an Observable', async () => {
    // When
    client.send('count');

    // Then
    expect(await client.take(3)).toEqual([1, 2, 3].map((data) => ({ event: 'count', data })));
  });

  it('reads an event from a binary message', async () => {
    // When
    client.socket.send(Buffer.from('{"event":"echo","data":1}'));

    // Then
    expect(await client.take(1)).toEqual([{ event: 'echo', data: 1 }]);
  });

  it('goes on after messages it can do nothing with', async () => {
    // When
    for (const text of [
      '',
      'no JSON',
      'null',
      '5',
      '[]',
      '{"event":{}}',
      '{"event":"__proto__"}',
      `{"event":"echo","data":${'['.repeat(5000)}${']'.repeat(5000)}}`,
    ]) {
      client.socket.send(text);
    }

    for (const event of ['unknown', 'silent', 'circular']) client.send(event);

    client.send('echo', 'alive');

    // Then
    expect(await client.take(1)).toEqual([{ event: 'echo', data: 'alive' }]);
  });

  it('tells that a handler failed, but not how', async () => {
    // When
    client.send('crashes', 1);

    // Then
    expect(await client.take(1)).toEqual([
      {
        event: 'exception',
        data: {
          status: 'error',
          message: 'Internal server error',
          cause: { pattern: 'crashes', data: 1 },
        },
      },
    ]);
  });

  it('asks guards for each message, who see the data of the client', async () => {
    // When
    client.send('members');
    client.send('join');
    client.send('members');

    // Then
    expect(await client.take(2)).toEqual([
      { event: 'exception', data: expect.objectContaining({ message: 'Forbidden resource' }) },
      { event: 'members', data: 'hi' },
    ]);
  });

  it('goes on with a stream after a value that is no JSON', async () => {
    // When
    client.send('circularStream');

    // Then
    expect(await client.take(1)).toEqual([{ event: 'after' }]);
  });

  it('ends the streams of a client that has left', async () => {
    // Given
    client.send('broken');
    client.send('endless');
    client.send('echo');
    await client.take(1);
    expect(endless.observed).toBe(true);

    // When
    client.socket.close();
    await client.closed;
    await Bun.sleep(5);

    // Then
    expect(endless.observed).toBe(false);
  });

  it('serves the gateways of another path, and the routes there', async () => {
    // Given
    const reader = await TestingClient.open(sut.buildUrl('/news?a=1'));

    // When
    reader.send('echo');

    const page = await fetch(sut.buildUrl('/news').replace('ws:', 'http:'));

    // Then
    expect(await reader.take(1)).toEqual([{ event: 'echo', data: 'news' }]);
    expect(await page.text()).toBe('a page');
  });

  it.each(['/elsewhere', '/news/', '/news/more', '/NEWS'])(
    'lets nobody connect on %s, where no gateway is',
    async (path) => {
      await expect(TestingClient.open(sut.buildUrl(path))).rejects.toThrow('refused');
    },
  );
});
