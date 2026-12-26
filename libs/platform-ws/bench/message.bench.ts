import { EventEmitter } from 'node:events';

import { WsAdapter } from '@nestjs/platform-ws';
import type { MessageMappingProperties } from '@nestjs/websockets';

import { from, isObservable, mergeAll, of } from 'rxjs';
import type { Observable } from 'rxjs';

import { MicroBench } from '@repo/micro-bench';

import { BacklogWatch } from '../src/adapters/backlog-watch.ts';
import { MessageQueue } from '../src/adapters/message-queue.ts';
import { Outbox } from '../src/adapters/outbox.ts';
import { WsLimits } from '../src/adapters/utils/ws-limits.ts';
import type { QueueSocket } from '../src/types/socket.ts';

// One message from its text to its answer, without the network and Nest's own layers around handlers
const message = JSON.stringify({ event: 'echo', data: { id: 42, text: 'hello' } });
const limits = new WsLimits({});

const handlers: MessageMappingProperties[] = [
  {
    message: 'echo',
    methodName: 'echo',
    isAckHandledManually: false,
    callback: (data: unknown) => Promise.resolve({ event: 'echo', data }),
  },
];

let answered = Promise.withResolvers<void>();

const socket: QueueSocket = {
  readyState: 1,
  send: (text) => {
    MicroBench.keep(text);
    answered.resolve();

    return 1;
  },
  getBufferedAmount: () => 0,
  ping: () => 1,
  pause: () => undefined,
  resume: () => undefined,
  terminate: () => undefined,
};

const queue = new MessageQueue(socket, limits, new Outbox(socket, new BacklogWatch()));

// As a client does, whose send() is then compared for every answer
const answering = { send: (): void => undefined };

queue.answerThrough(answering, answering.send);
queue.bind(new Map(handlers.map(({ message: event, callback }) => [event, callback])));

MicroBench.add('message to answer', () => {
  answered = Promise.withResolvers();
  queue.push(message);

  return answered.promise;
});

// The reference: what Nest's adapter does with the same message
const client = Object.assign(new EventEmitter(), {
  readyState: 1,
  bufferedAmount: 0,
  send: (text: string, done: () => void): void => {
    MicroBench.keep(text);
    done();
    answered.resolve();
  },
});

const unwrap = async (result: unknown): Promise<Observable<unknown>> => {
  const value = await result;

  return isObservable(value) ? value : of(value);
};

new WsAdapter().bindMessageHandlers(client, handlers, (result) =>
  from(unwrap(result)).pipe(mergeAll()),
);

MicroBench.add("message to answer, Nest's WsAdapter", () => {
  answered = Promise.withResolvers();
  client.emit('message', { data: message });

  return answered.promise;
});

await MicroBench.emit();
