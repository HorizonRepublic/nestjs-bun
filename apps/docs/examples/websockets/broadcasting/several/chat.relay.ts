import { RedisClient } from 'bun';

import { Injectable } from '@nestjs/common';
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

import { Subject } from 'rxjs';

import type { RoomMessage } from '../rooms.ts';

const { REDIS_URL } = process.env;

// By default a client gives up when Redis is away for half a minute
const options = { maxRetries: 1_000_000 };

@Injectable()
export class ChatRelay implements OnModuleInit, OnApplicationShutdown {
  readonly messages = new Subject<RoomMessage>();

  private readonly publisher = new RedisClient(REDIS_URL, options);
  private readonly subscriber = new RedisClient(REDIS_URL, options);

  async onModuleInit() {
    await this.subscriber.subscribe('chat', (message) => {
      this.messages.next(JSON.parse(message));
    });
  }

  async send(message: RoomMessage) {
    await this.publisher.publish('chat', JSON.stringify(message));
  }

  onApplicationShutdown() {
    this.publisher.close();
    this.subscriber.close();
  }
}
