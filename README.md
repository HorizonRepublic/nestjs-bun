# nestjs-bun

NestJS adapters for Bun-native APIs, built for performance: HTTP on `Bun.serve`, WebSockets, an HTTP client on `fetch`, Redis on `Bun.redis` and more.

> **Status:** early development. Nothing is published yet, and APIs will change.

## Packages

Packages are published under the `@nestjs-bun` scope.

| Package                                                     | Description                       | Coverage                                                                                                                                                                  |
| ----------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`@nestjs-bun/platform`](libs/platform)                     | HTTP adapter on `Bun.serve`       | [![coverage](https://img.shields.io/codecov/c/github/HorizonRepublic/nestjs-bun/main?component=platform)](https://app.codecov.io/gh/HorizonRepublic/nestjs-bun)           |
| [`@nestjs-bun/platform-ws`](libs/platform-ws)               | WebSocket gateways on `Bun.serve` | [![coverage](https://img.shields.io/codecov/c/github/HorizonRepublic/nestjs-bun/main?component=platform-ws)](https://app.codecov.io/gh/HorizonRepublic/nestjs-bun)        |
| [`@nestjs-bun/platform-socket.io`](libs/platform-socket.io) | Socket.IO gateways on `Bun.serve` | [![coverage](https://img.shields.io/codecov/c/github/HorizonRepublic/nestjs-bun/main?component=platform-socket-io)](https://app.codecov.io/gh/HorizonRepublic/nestjs-bun) |

## Documentation

- [Getting started](docs/guides/getting-started.md)
- [Moving an application](docs/guides/migration.md) from Express, Fastify or Node
- [Deployment](docs/guides/deployment.md) and [performance](docs/guides/performance.md)
- [All guides and notes](docs/README.md)

## Requirements

- [Bun](https://bun.com) 1.5 or newer
- [NestJS](https://nestjs.com) 12.7 or newer

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup and workflow and [CONVENTIONS.md](CONVENTIONS.md) for code rules. Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
