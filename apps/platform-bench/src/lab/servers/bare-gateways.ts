import type { ListenAddress } from '../../types/listen-address.ts';
import { BareContent } from './bare-content.ts';

type GatewayStarter = (address: ListenAddress) => void | Promise<void>;

/** Sockets without Nest: those of `Bun.serve`, and Socket.IO on its own engine for Bun. */
export abstract class BareGateways {
  private static readonly topic = 'everybody';

  /** Where clients of Socket.IO ask; the engine alone would wait elsewhere. */
  private static readonly enginePath = '/socket.io/';

  private static readonly starters: Readonly<Record<string, GatewayStarter>> = {
    messages: (address) => {
      BareGateways.startMessages(address);
    },
    rooms: async (address) => BareGateways.startRooms(address),
  };

  public static has(name: string): boolean {
    return Object.hasOwn(BareGateways.starters, name);
  }

  public static async start(name: string, address: ListenAddress): Promise<void> {
    await BareGateways.starters[name]?.(address);
  }

  private static startMessages({ host, port }: ListenAddress): void {
    const { topic } = BareGateways;

    const server = Bun.serve({
      hostname: host,
      port,
      development: false,
      fetch: (request, upgrading) =>
        upgrading.upgrade(request)
          ? undefined
          : new Response(null, { status: BareContent.notFound }),
      websocket: {
        open: (socket): void => {
          socket.subscribe(topic);
        },
        message: (socket, text): void => {
          const { event, data }: { event: string; data: unknown } = JSON.parse(String(text));
          const answer = JSON.stringify({ event, data });

          if (event === 'echo') {
            socket.send(answer);
          } else {
            server.publish(topic, answer);
          }
        },
      },
    });
  }

  private static async startRooms({ host, port }: ListenAddress): Promise<void> {
    const { Server: Engine } = await import('@socket.io/bun-engine');
    const { Server } = await import('socket.io');
    const io = new Server();
    const engine = new Engine({ path: BareGateways.enginePath });

    io.bind(engine);

    io.on('connection', (socket) => {
      socket.on('echo', (data: unknown) => socket.emit('echo', data));
      socket.on('broadcast', (data: unknown) => io.emit('broadcast', data));
    });

    Bun.serve({ hostname: host, port, development: false, ...engine.handler() });
  }
}
