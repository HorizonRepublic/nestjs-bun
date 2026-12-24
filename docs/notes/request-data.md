# Data of the current request

To reach the user, the tenant or a request id from any service, prefer `AsyncLocalStorage` to request-scoped providers. A request-scoped provider makes Nest build it, and every provider and controller that depends on it, again for each request. With `AsyncLocalStorage` they stay singletons, and only the data belongs to the request.

[nestjs-cls](https://papooch.github.io/nestjs-cls/) wraps it for Nest and works with `BunAdapter` as it is:

```ts
@Module({
  imports: [
    ClsModule.forRoot({
      global: true,
      middleware: {
        mount: true,
        initializePlugins: false,
        resolveProxyProviders: false,
        setup: (cls, request) => cls.set('language', request.headers['accept-language']),
      },
    }),
  ],
})
export class AppModule {}

@Injectable()
export class Greeter {
  constructor(private readonly cls: ClsService) {}

  language(): string | undefined {
    return this.cls.get('language');
  }
}
```

- **The two `false` options** save most of what the package costs per request. Leave them out if you use its plugins, such as the transactional one, or its proxy providers: both need them.
- **It runs for every request**, also for routes that never read the data. An application with one rarely used request-scoped provider gains little.
- **`setup` runs before guards**, so there is no `request.user` yet. Call `cls.set()` in the guard that finds the user.
- **Middleware does not run for messages of WebSocket gateways.** The package has a guard and an interceptor for them.

Request-scoped providers keep working, and are fine where speed does not matter.
