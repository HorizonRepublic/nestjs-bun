import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

@WebSocketGateway(4000, { path: '/dogs', host: '127.0.0.1' })
export class DogsGateway {
  @SubscribeMessage('bark')
  bark() {
    return { event: 'bark', data: 'Woof' };
  }
}
