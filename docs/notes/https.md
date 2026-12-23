# HTTPS

`NestFactory.create(AppModule, new BunAdapter(), { httpsOptions: { key, cert } })` serves HTTPS on Bun's own TLS; WebSocket gateways on the same port become `wss:`.

Taken from `httpsOptions`: `key`, `cert`, `ca`, `crl`, `passphrase`, `ciphers`, `honorCipherOrder`, `minVersion`, `maxVersion`, `requestCert`, `rejectUnauthorized` and `secureOptions`. TLS 1.2 is the lowest version unless `minVersion` says otherwise.

Anything else stops the start, such as `pfx` and `SNICallback`: Bun would ignore it without a word. So does a missing key or certificate, with which Bun would serve plain HTTP. Convert a PFX with `openssl pkcs12 -in server.pfx -nodes`.

With `requestCert: true` a client without a valid certificate gets no connection. The certificate itself is not available to handlers yet, so `rejectUnauthorized: false` lets everybody in without a way to tell them apart.

# Closing

With `return503OnClosing: true` new requests get a 503 and a closed connection as soon as `app.close()` is called, while the shutdown hooks run. Requests that already run are answered.
