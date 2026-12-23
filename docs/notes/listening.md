# Listening

`app.listen()` takes a port and a host, the path of a Unix socket, or an object:

```ts
await app.listen('/run/app.sock');
await app.listen({ port: 3000, host: '0.0.0.0', reusePort: true });
```

- A text is a path when it has a `/` in it. Any other text that is no number stops the start, where Node would create a file of that name.
- `reusePort` lets several processes listen on one port. The system spreads new connections over them; Linux does so evenly, macOS does not.
- A client of a Unix socket has no address, so `request.ip` is undefined. For the proxy in front of it, set `trustProxy: true`; "loopback", lists of addresses and a function do not match it, as they go by the address.
