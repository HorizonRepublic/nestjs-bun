// oxlint-disable-next-line no-restricted-imports -- Express and Fastify listen by it
import { Server } from 'node:http';

// Imported before an example on Express or Fastify: it listens on a free port, and tells which
const listen: unknown = Reflect.get(Server.prototype, 'listen');

const listenAnywhere = function (
  this: Server,
  _port: unknown,
  ...rest: unknown[]
): unknown {
  this.once('listening', () => {
    const address = this.address();

    if (typeof address === 'object') process.stdout.write(`@@${address?.port}\n`);
  });

  return typeof listen === 'function'
    ? Reflect.apply(listen, this, [0, ...rest])
    : this;
};

Object.assign(Server.prototype, { listen: listenAnywhere });
