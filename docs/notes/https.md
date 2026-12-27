# HTTPS

`NestFactory.create(AppModule, new BunAdapter(), { httpsOptions: { key, cert } })` serves HTTPS on Bun's own TLS; WebSocket gateways on the same port become `wss:`.

Taken from `httpsOptions`: `key`, `cert`, `ca`, `crl`, `passphrase`, `ciphers`, `honorCipherOrder`, `minVersion`, `maxVersion`, `requestCert`, `rejectUnauthorized` and `secureOptions`. The server chooses the cipher unless `honorCipherOrder` is `false`, as on Node. TLS 1.2 is the lowest version unless `minVersion` says otherwise.

Anything else stops the start, such as `pfx`, `SNICallback`, commands of OpenSSL in `ciphers` (`@SECLEVEL=0`) and a choice among the ciphers of TLS 1.3, which are always all on: Bun would ignore it without a word. So does a missing key or certificate, with which Bun would serve plain HTTP. Convert a PFX with `openssl pkcs12 -in server.pfx -nodes`.

With `requestCert: true` a client without a valid certificate gets no connection. The certificate itself is not available to handlers yet, so `rejectUnauthorized: false` lets everybody in without a way to tell them apart.

A handler that leaves a body unread and works longer than `bodyTimeout` may lose its answer over HTTPS, as may slow middleware before the parsers: see [limits](limits.md).

A new certificate needs a restart: the server has no `setSecureContext()`.

The server agrees on no protocol by ALPN and speaks HTTP/1.1 with everybody, which only clients that insist on ALPN notice.

## Closing

With `return503OnClosing: true` new requests get a 503 and a closed connection as soon as `app.close()` is called, while the shutdown hooks run. Requests that already run are answered and open WebSockets go on, but Socket.IO clients that poll get the 503 too.
