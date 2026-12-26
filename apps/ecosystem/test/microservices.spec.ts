import type { AddressInfo } from 'node:net';

import {
  BadGatewayException,
  Controller,
  Get,
  HttpStatus,
  Module,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import {
  ClientProxyFactory,
  EventPattern,
  MessagePattern,
  Payload,
  Transport,
} from '@nestjs/microservices';
import type { ClientProxy, MicroserviceOptions } from '@nestjs/microservices';

import type { Observable } from 'rxjs';
import { catchError, firstValueFrom, throwError } from 'rxjs';

import { Crowd } from './testing/crowd.ts';
import { TestApp } from './testing/test-app.ts';

interface ListeningServer {
  address(): AddressInfo;
}

const { RpcException }: typeof import('@nestjs/microservices') = await import(
  TestApp.resolveNestCopy('@nestjs/microservices')
);

const host = '127.0.0.1';
const Pattern = { double: 'double', refuse: 'refuse', noted: 'noted' } as const;
const crowd = new Crowd();
let client: ClientProxy;
let noted = Promise.withResolvers<string>();

@Controller()
class NumberService {
  @MessagePattern(Pattern.double)
  public async double(@Payload() number: number): Promise<number> {
    await crowd.gather();

    return number * 2;
  }

  @MessagePattern(Pattern.refuse)
  public refuse(): never {
    throw new RpcException('not allowed');
  }

  @EventPattern(Pattern.noted)
  public note(@Payload() text: string): void {
    noted.resolve(text);
  }
}

@Controller()
class NumberController {
  @Get('double/:number')
  public double(@Param('number', ParseIntPipe) number: number): Observable<number> {
    return client.send<number>(Pattern.double, number);
  }

  @Get('refused')
  public refuse(): Observable<unknown> {
    return client
      .send<unknown>(Pattern.refuse, {})
      .pipe(catchError(({ message }: Error) => throwError(() => new BadGatewayException(message))));
  }

  @Post('notes/:text')
  public note(@Param('text') text: string): Observable<unknown> {
    return client.emit<unknown>(Pattern.noted, text);
  }
}

@Module({ controllers: [NumberController, NumberService] })
class NumberModule {}

describe.each(TestApp.adapters)('A hybrid application over TCP on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeEach(async () => {
    noted = Promise.withResolvers();

    app = await TestApp.start(NumberModule, createAdapter(), async (created) => {
      const service = created.connectMicroservice<MicroserviceOptions>({
        transport: Transport.TCP,
        options: { host, port: 0 },
      });

      await created.startAllMicroservices();

      const { port } = service.unwrap<ListeningServer>().address();

      client = ClientProxyFactory.create({ transport: Transport.TCP, options: { host, port } });
    });
  });

  afterEach(async () => {
    await client.close();
    await app.close();
  });

  it('answers requests at once, each with its own number', async () => {
    // When
    const answers = await crowd.send(async (index) => {
      const response = await TestApp.get(app, `/double/${index}`);

      return response.json();
    });

    // Then
    expect(answers).toEqual(answers.map((_, index) => index * 2));
  });

  it('hands an event over', async () => {
    // When
    const response = await TestApp.post(app, '/notes/hello', {});

    // Then
    expect(response.status).toBe(HttpStatus.CREATED);
    expect(await noted.promise).toBe('hello');
  });

  it('hands an error of the service back', async () => {
    // When
    const response = await TestApp.get(app, '/refused');

    // Then
    expect(response.status).toBe(HttpStatus.BAD_GATEWAY);
    expect(await response.json()).toMatchObject({ message: 'not allowed' });
  });

  it('takes neither HTTP nor TCP after the close', async () => {
    // Given
    const url = await app.getUrl();

    // When
    await app.close();

    // Then
    await expect(fetch(url)).rejects.toThrow('ECONNREFUSED');

    await expect(firstValueFrom(client.send(Pattern.double, 1))).rejects.toThrow('ECONNREFUSED');
  });
});
