import { Logger } from '@nestjs/common';
import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

@WebSocketGateway()
export class CatsGateway {
  private readonly logger = new Logger(CatsGateway.name);

  @SubscribeMessage('nap')
  async nap() {
    this.logger.log('Tom falls asleep');
    await Bun.sleep(200);

    return { event: 'awake', data: 'Tom' };
  }
}
