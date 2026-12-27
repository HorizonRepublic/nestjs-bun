# Behind a proxy

A load balancer or reverse proxy connects to your app itself, so `req.ip` is the address of the proxy. It sends the client's own address in `X-Forwarded-For`. Any client can send that header too, so nothing reads it until you say whom to trust:

```ts
const adapter = new BunAdapter({ trustProxy: 'loopback, 10.0.0.0/8' });
```

| `trustProxy`                                 | Trusts                                                               |
| -------------------------------------------- | -------------------------------------------------------------------- |
| not set, `false`                             | nobody                                                               |
| `'10.0.0.4'`, `'10.0.0.0/8'`                 | that address or subnet                                               |
| `'loopback'`, `'linklocal'`, `'uniquelocal'` | the usual private ranges                                             |
| a comma-separated text or an array           | each of them                                                         |
| `(address, hop) => boolean`                  | what the function decides; `hop` 0 is the peer                       |
| `true`                                       | everyone: only where the proxy replaces `X-Forwarded-For`, see below |

With `true`, `req.ip` is the first address of the header. So the proxy has to **replace** it, as nginx does with `proxy_set_header X-Forwarded-For $remote_addr`. With `$proxy_add_x_forwarded_for` it only adds to what the client has sent, who then chooses the address. Nobody may reach the app past the proxy either. Name the addresses where you can.

For a request from a trusted proxy:

- `req.ip` is the last address that is not a trusted proxy, and `req.ips` lists the addresses from there on.
- `req.protocol` and `req.secure` come from `X-Forwarded-Proto`.
- `req.hostname`, which also picks routes by host, comes from `X-Forwarded-Host`.

Read these while the request runs, or in a listener of the response (`finish`, `close`). Other work that goes on after the answer no longer sees the connection, so there they may be missing or name the proxy.

**Coming from Express?** The number of proxies (`app.set('trust proxy', 1)`) throws here: it cannot tell a proxy from a client that sends the header itself. Name the addresses instead. Subnets are written as `10.0.0.0/8`, not with a mask, and a function has to return `true` itself, not just something truthy.
