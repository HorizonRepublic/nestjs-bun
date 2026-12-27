# nestjs-bun

NestJS adapters for Bun-native APIs, built for performance: HTTP on `Bun.serve`, WebSockets, an HTTP client on `fetch`, Redis on `Bun.redis` and more.

> **Status:** early development. Nothing is published yet, and APIs will change.

## Packages

All packages use the `@nestjs-bun` scope.

| Package                                                     | Description                       | Coverage                                                                                                                                                                  |
| ----------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@nestjs-bun/platform`](libs/platform)                     | HTTP adapter on `Bun.serve`       | [![coverage](https://img.shields.io/codecov/c/github/HorizonRepublic/nestjs-bun/main?component=platform)](https://app.codecov.io/gh/HorizonRepublic/nestjs-bun)           |
| [`@nestjs-bun/platform-ws`](libs/platform-ws)               | WebSocket gateways on `Bun.serve` | [![coverage](https://img.shields.io/codecov/c/github/HorizonRepublic/nestjs-bun/main?component=platform-ws)](https://app.codecov.io/gh/HorizonRepublic/nestjs-bun)        |
| [`@nestjs-bun/platform-socket.io`](libs/platform-socket.io) | Socket.IO gateways on `Bun.serve` | [![coverage](https://img.shields.io/codecov/c/github/HorizonRepublic/nestjs-bun/main?component=platform-socket-io)](https://app.codecov.io/gh/HorizonRepublic/nestjs-bun) |

## Documentation

The documentation site is in [`apps/docs`](apps/docs) and is not online yet. To read it locally, run `bun install`, then `bun run dev` in that folder.

## Requirements

- [Bun](https://bun.com) 1.5 or newer
- [NestJS](https://nestjs.com) 12.7 or newer

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup and workflow, and [CONVENTIONS.md](CONVENTIONS.md) for the code rules. Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
