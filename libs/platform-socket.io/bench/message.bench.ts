import { EventEmitter } from 'node:events';

import { IoAdapter } from '@nestjs/platform-socket.io';
import type { MessageMappingProperties } from '@nestjs/websockets';

import { from, isObservable, mergeAll, of } from 'rxjs';
import type { Observable } from 'rxjs';

import { MicroBench } from '@repo/micro-bench';

import { BunIoAdapter } from '../src/adapters/bun-io-adapter.ts';

// One message from the "socket.io" package to its answer, without the network and Nest's own layers
const message = { id: 42, text: 'hello' };

const handlers: MessageMappingProperties[] = [
  {
    message: 'echo',
    methodName: 'echo',
    isAckHandledManually: false,
    callback: (data: unknown) => Promise.resolve(data),
  },
];

const unwrap = async (result: unknown): Promise<Observable<unknown>> => {
  const value = await result;

  return isObservable(value) ? value : of(value);
};

const connect = (adapter: IoAdapter): EventEmitter => {
  const client = Object.assign(new EventEmitter(), { connected: true });

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- all the adapters use of a client
  const socket = client as unknown as Parameters<IoAdapter['bindMessageHandlers']>[0];

  adapter.bindMessageHandlers(socket, handlers, (result) => from(unwrap(result)).pipe(mergeAll()));

  return client;
};

const send = (client: EventEmitter): Promise<void> => {
  const { promise, resolve } = Promise.withResolvers<void>();

  client.emit('echo', message, (answer: unknown) => {
    MicroBench.keep(answer);
    resolve();
  });

  return promise;
};

const ours = connect(new BunIoAdapter());
const reference = connect(new IoAdapter());

MicroBench.add('message to acknowledgement', () => send(ours));
MicroBench.add("message to acknowledgement, Nest's IoAdapter", () => send(reference));

await MicroBench.emit();
