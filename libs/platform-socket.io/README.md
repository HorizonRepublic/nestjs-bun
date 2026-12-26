# @nestjs-bun/platform-socket.io

NestJS Socket.IO gateways on `Bun.serve`, through the official [`@socket.io/bun-engine`](https://github.com/socketio/bun-engine).

> **Status:** early development. Nothing is published yet, and APIs will change.

```ts
const app = await NestFactory.create(AppModule, new BunAdapter());

app.useWebSocketAdapter(new BunIoAdapter(app));
await app.listen(3000);
```

Gateways, guards, pipes, interceptors and filters work as with Nest's `IoAdapter`, and so do rooms, namespaces, acknowledgements and adapters such as the one for Redis. Options and authorization are described in [Socket.IO gateways](https://github.com/HorizonRepublic/nestjs-bun/blob/main/docs/notes/socket-io.md).

## Requirements

- [Bun](https://bun.com) 1.5 or newer
- [NestJS](https://nestjs.com) 12.7 or newer, with `@nestjs/websockets` and `@nestjs/platform-socket.io`, on [`@nestjs-bun/platform`](https://github.com/HorizonRepublic/nestjs-bun/tree/main/libs/platform)

## License

[MIT](https://github.com/HorizonRepublic/nestjs-bun/blob/main/LICENSE)
