import { connect } from 'node:net';

import { Body, Controller, Get, Header, Post, Req, Res } from '@nestjs/common';
import { NodeAdapter } from '@nestjs/platform-node';
import type { NodeRequest, NodeResponse } from '@nestjs/platform-node';

import {
  BunAdapter,
  BunHttpRequest,
  BunHttpResponse,
} from '@nestjs-bun/platform';

import type { RunningApp } from '../../support/running-app.ts';
import { RunningExample } from '../../support/running-example.ts';
import { serveOn } from '../support/serve-on.ts';

const folder = 'coming-to-bun/from-the-node-adapter';

type AnyRequest = BunHttpRequest | NodeRequest;
type AnyResponse = Pick<
  BunHttpResponse,
  keyof BunHttpResponse & keyof NodeResponse
>;

@Controller('cats')
class CatsController {
  @Get('agent')
  public readAgent(@Req() request: AnyRequest): object {
    return { agent: request.headers['user-agent'], url: request.url };
  }

  @Get('ended')
  public end(@Res() response: AnyResponse): void {
    response.end('<b>Tom</b>');
  }

  @Get('status')
  public sendStatus(@Res() response: AnyResponse): void {
    response.statusCode = 799;
    response.end();
  }

  @Get('message')
  public sendMessage(@Res() response: AnyResponse): void {
    response.statusMessage = 'Purring';
    response.end('Tom');
  }

  @Get('headers')
  @Header('Content-Type', 'application/json')
  public readHeaders(@Res({ passthrough: true }) response: AnyResponse): object {
    response.setHeader('X-Lives', 9);
    response.setHeader('X-Names', ['Tom', 'Mia']);

    return [response.getHeader('X-Lives'), response.getHeader('X-Names')];
  }

  @Get('function')
  public giveFunction(): unknown {
    return () => 'Tom';
  }

  @Get('neighbor')
  public changeNeighbor(): object {
    const cat: Record<string, unknown> = { name: 'Tom' };

    const toJSON = (): string => {
      cat['mood'] = 'changed';

      return 'Ann';
    };

    return Object.assign(cat, { owner: { toJSON }, mood: 'calm' });
  }

  @Post()
  public create(@Body() cat: unknown): object {
    return { cat: cat ?? 'nothing' };
  }

  @Get('files/*path')
  public readFile(): string {
    return 'found';
  }
}

type Outcomes = Record<'node' | 'bun', unknown>;

const onBoth = async (
  ask: (app: RunningApp) => Promise<unknown>,
): Promise<Outcomes> => {
  await using node = await serveOn(new NodeAdapter(), CatsController);
  await using bun = await serveOn(new BunAdapter(), CatsController);

  return { node: await ask(node), bun: await ask(bun) };
};

const readText = async (path: string, init?: RequestInit): Promise<Outcomes> =>
  onBoth(async (app) => (await app.fetch(path, init)).text());

// As a client that does not escape or join anything
const sendRaw = async (
  { url }: RunningApp,
  target: string,
  headers: string,
): Promise<string> => {
  const { hostname, port } = new URL(url);
  const socket = connect(Number(port), hostname);

  socket.write(
    `GET ${target} HTTP/1.1\r\nHost: cats\r\nConnection: close\r\n${headers}\r\n`,
  );

  return Buffer.concat(await Array.fromAsync(socket)).toString();
};

describe('Coming to Bun / From the Node adapter', () => {
  it.each(['node/on-any-port.ts', 'main.ts'])(
    'answers the same with %s',
    async (main) => {
      await using app = await RunningExample.start(`${folder}/${main}`);

      expect(await (await app.fetch('/cats/Tom')).json()).toEqual({
        name: 'Tom',
        breed: 'Maine Coon',
      });
    },
  );

  it('leaves the fields of a form flat', async () => {
    const body = new URLSearchParams({ 'owner[name]': 'Ann' });

    expect(await readText('/cats', { method: 'POST', body })).toEqual({
      node: '{"cat":{"owner":{"name":"Ann"}}}',
      bun: '{"cat":{"owner[name]":"Ann"}}',
    });
  });

  it('refuses a deep path', async () => {
    const path = `/cats/files${'/a'.repeat(31)}`;

    expect(await onBoth(async (app) => (await app.fetch(path)).status)).toEqual({
      node: 200,
      bun: 404,
    });
  });

  it('joins a header that is sent twice, and escapes the address', async () => {
    const answers = await onBoth(async (app) => {
      const answer = await sendRaw(
        app,
        '/cats/agent?name="Tom"',
        'User-Agent: one\r\nUser-Agent: two\r\n',
      );

      return JSON.parse(answer.split('\r\n\r\n')[1] ?? '');
    });

    expect(answers).toEqual({
      node: { agent: 'one', url: '/cats/agent?name="Tom"' },
      bun: { agent: 'one, two', url: '/cats/agent?name=%22Tom%22' },
    });
  });

  it('names the type of what end() sends', async () => {
    const types = await onBoth(async (app) =>
      (await app.fetch('/cats/ended')).headers.get('content-type'),
    );

    expect(types).toEqual({ node: null, bun: 'text/plain; charset=utf-8' });
  });

  it('sends no unknown status and no message of its own', async () => {
    expect(
      await onBoth(async (app) => (await app.fetch('/cats/status')).status),
    ).toEqual({
      node: 799,
      bun: 500,
    });

    expect(
      await onBoth(async (app) => (await app.fetch('/cats/message')).statusText),
    ).toEqual({
      node: 'Purring',
      bun: 'OK',
    });
  });

  it('reads headers as texts', async () => {
    expect(await readText('/cats/headers')).toEqual({
      node: '[9,["Tom","Mia"]]',
      bun: '["9","Tom, Mia"]',
    });
  });

  it('sends nothing for a function, and an object as it was', async () => {
    expect(await readText('/cats/function')).toEqual({
      node: '() => "Tom"',
      bun: '',
    });

    expect(await readText('/cats/neighbor')).toEqual({
      node: '{"name":"Tom","owner":"Ann","mood":"changed"}',
      bun: '{"name":"Tom","owner":"Ann","mood":"calm"}',
    });
  });
});
