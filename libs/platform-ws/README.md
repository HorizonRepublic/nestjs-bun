# @nestjs-bun/platform-ws

NestJS WebSocket gateways on `Bun.serve`.

> **Status:** early development. Nothing is published yet, and APIs will change.

```ts
const app = await NestFactory.create(AppModule, new BunAdapter());

app.useWebSocketAdapter(new BunWsAdapter(app));
await app.listen(3000);
```

Gateways, guards, pipes, interceptors and filters work as they do with Nest's `WsAdapter`. The [documentation](https://github.com/HorizonRepublic/nestjs-bun/tree/main/apps/docs) covers options, broadcasting and authorization.

## Requirements

- [Bun](https://bun.com) 1.5 or newer
- [NestJS](https://nestjs.com) 12.7 or newer, with `@nestjs/websockets`, on [`@nestjs-bun/platform`](https://github.com/HorizonRepublic/nestjs-bun/tree/main/libs/platform)

## License

[MIT](https://github.com/HorizonRepublic/nestjs-bun/blob/main/LICENSE)
