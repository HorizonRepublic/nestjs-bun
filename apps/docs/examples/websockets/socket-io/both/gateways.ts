import { SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';

// #region gateways
@WebSocketGateway({ path: '/cats' })
export class CatsGateway {
  @SubscribeMessage('call')
  call() {
    return { event: 'answer', data: 'Meow' };
  }
}

@WebSocketGateway({ namespace: 'dogs' })
export class DogsGateway {
  @SubscribeMessage('call')
  call() {
    return { event: 'answer', data: 'Woof' };
  }
}
// #endregion
