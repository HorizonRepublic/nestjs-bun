---
title: Proxies
searchTitle: NestJS on Bun behind nginx or Caddy
description: How to get the client's address behind a proxy, configure nginx or Caddy, run in containers, and serve HTTPS without a proxy.
---

Behind a proxy, `request.ip` is the proxy's address until you say which proxies to trust. For a proxy on the same machine, that looks like this:

```ts file="http/proxies/main.ts" {8-9}

```

`idleTimeout` has to be longer than the time the proxy keeps an idle connection open, which is 60 seconds for nginx. If the application closed the connection first, clients would get an occasional `502`.

The adapter now reads the client's details from the proxy's headers:

| Header              | Sets                                                                                                  |
| ------------------- | ----------------------------------------------------------------------------------------------------- |
| `X-Forwarded-For`   | `request.ip`, the last address that isn't a trusted proxy, and `request.ips`                          |
| `X-Forwarded-Proto` | `request.protocol` and `request.secure`                                                               |
| `X-Forwarded-Host`  | `request.hostname`, also for [routes by host](https://docs.nestjs.com/controllers#sub-domain-routing) |

## Whom to trust

| `trustProxy`                          | Trusts                                                          |
| ------------------------------------- | --------------------------------------------------------------- |
| not set, `false`                      | nobody                                                          |
| `'10.0.0.4'`, `'10.0.0.0/8'`          | a single address or a subnet. Netmasks aren't accepted          |
| `'loopback'`                          | this machine                                                    |
| `'uniquelocal'`, `'linklocal'`        | private networks, such as container networks                    |
| `'loopback, 10.0.0.0/8'`, or an array | everything in the list                                          |
| `(address, hop) => boolean`           | whatever the function decides. `hop` is 0 for the nearest proxy |
| `true`                                | everyone                                                        |

:::danger[Warning]
With `true`, a client can send its own `X-Forwarded-For` and choose its address. Only use it if the proxy replaces the header and nobody can reach the application without going through the proxy.
:::

Express also accepts a number of proxies. Here, the application fails to start with one. When you can't know the addresses, `(address, hop) => hop < 1` counts the way Express does with `1`, and is as dangerous as `true`. The function has to return `true` itself; other truthy values don't count.

## nginx

This configuration passes on everything the application needs, including WebSockets:

```nginx file="http/proxies/nginx.conf" title="/etc/nginx/conf.d/cats.conf"

```

- `client_max_body_size` is the largest upload nginx accepts. Without it, anything above 1 MB gets a `413` from nginx.
- `$remote_addr` replaces any `X-Forwarded-For` the client has sent.
- `Host` keeps the host name the client asked for. Gateways compare it with the page that opens a WebSocket.
- `proxy_read_timeout` is how long the application may go without sending anything. The default of 60 seconds would cut off idle WebSockets and slow responses.

### In containers

In Docker Compose, the proxy finds the application by its service name, here `app`. Replace `upstream` in the file:

```nginx file="http/proxies/containers.conf" title="/etc/nginx/conf.d/cats.conf" {3-4}

```

With `resolve`, nginx asks Docker's DNS server, `127.0.0.11`, every 5 seconds. Otherwise it keeps the first address it got, and answers `502` once a new container has a different one. You need nginx 1.27.3 or newer for this.

The proxy now has a private address, so set `trustProxy: 'uniquelocal'`. With `'loopback'`, `request.ip` is the proxy's address, and `express-session` does not send cookies that have `secure: true`. Do not publish the application's port, or clients can bypass the proxy.

### Another proxy in front of nginx

When a load balancer or CDN in front of nginx terminates HTTPS, nginx has to pass on the headers it receives from there. Replace these two lines:

```nginx file="http/proxies/second-proxy.conf" title="/etc/nginx/conf.d/cats.conf"

```

Then list both proxies: `trustProxy: ['loopback', '10.0.0.4']`. Make nginx accept connections only from the load balancer, because anyone else could send the header themselves and claim to use HTTPS.

## Caddy

With Caddy, `reverse_proxy` is all you need: it sets the headers itself, drops the ones the client sent and passes WebSockets on. It does keep connections open for two minutes, though, which is longer than your `idleTimeout`. Shorten that with `keepalive 60s` in a `transport http` block inside `reverse_proxy`.

Behind a load balancer, Caddy drops the load balancer's headers too, and `request.secure` is `false`. To trust them, add `servers { trusted_proxies static private_ranges }` to Caddy's global options, or put the load balancer's addresses in place of `private_ranges`. List both proxies in `trustProxy` as well.

## A Unix socket

Pass `app.listen()` a path with a `/`, and the application listens on a socket file instead of a port. In nginx, point to it with `server unix:/run/cats/app.sock;`. At first, only the user that runs Bun can connect. Open the file to the proxy with `chmod()` from `node:fs/promises`. Otherwise nginx answers `502` and logs `Permission denied`:

```ts file="http/proxies/socket.ts" region="listen" title="main.ts" {2}

```

Now it's the folder that has to keep others out. Make the application's user its owner, give it the proxy's group, and set the mode to `750`.

Only `trustProxy: true` has any effect here, because clients of a socket have no address. The proxy has to replace `X-Forwarded-For`, as the first nginx configuration on this page does. A killed process leaves the socket file behind, and the next start fails with `EADDRINUSE`. Delete the file before you start.

## HTTPS

Without a proxy, the application can serve HTTPS itself. Pass `httpsOptions` in the third argument, after the adapter:

```ts file="http/https/main.ts" {7-10,12-14}

```

| Option                     | What it does                                                                     |
| -------------------------- | -------------------------------------------------------------------------------- |
| `key`, `cert`              | The private key and the certificate, in PEM format. Both are required            |
| `passphrase`               | Decrypts an encrypted key                                                        |
| `ca`, `requestCert`        | The authority that signs client certificates, and whether to ask clients for one |
| `minVersion`, `maxVersion` | The TLS versions to accept. The minimum defaults to 1.2                          |

`crl`, `ciphers`, `honorCipherOrder`, `rejectUnauthorized` and `secureOptions` work as in Node.js. With `rejectUnauthorized: false`, clients without a valid certificate get in, and your handlers cannot tell them apart. With any other option, such as `SNICallback` or `pfx`, the application fails to start. Convert a PFX file with `openssl pkcs12 -in server.pfx -nodes -out server.pem` and read the result for both `key` and `cert`.

To load a new certificate, restart the application. The server only speaks HTTP/1.1, so use a proxy if you need HTTP/2.
