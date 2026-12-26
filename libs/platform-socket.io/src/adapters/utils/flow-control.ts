import type { EngineClient, SocketData } from '../../types/engine.ts';

/**
 * Tells an application when a WebSocket client is behind, by `transport.writable` and "drain" of
 * `socket.conn`, as engine.io does.
 *
 * Why: the engine takes every write for done at once. It still hands all of them to Bun, whose limits
 * end a client that falls too far behind.
 */
export abstract class FlowControl {
  private static readonly drain = 'drain';

  /** For a transport that has just got its socket. */
  public static watch(socket: Bun.ServerWebSocket<SocketData>): void {
    const { data } = socket;
    let isOpen = data.transport.writable;

    Object.defineProperty(data.transport, 'writable', {
      configurable: true,
      enumerable: true,

      // The engine asks it too, before it hands over what is to be sent
      get: () => isOpen && (data.isFlushing || !data.isBehind),
      set: (value: boolean) => {
        isOpen = value;
      },
    });
  }

  /** What Bun has answered to a `send()`: below 0 when something waits, above when nothing does. */
  public static note(data: SocketData, status: number): void {
    if (status !== 0) data.isBehind = status < 0;
  }

  /** Bun has sent a part of what waits. */
  public static settle(socket: Bun.ServerWebSocket<SocketData>): void {
    const { data } = socket;

    if (socket.getBufferedAmount() > 0) return;

    const { whenDrained } = data;

    data.isBehind = false;
    data.whenDrained = null;
    whenDrained?.();
  }

  public static addTo(client: EngineClient): void {
    FlowControl.holdDrain(client);
    FlowControl.flushInTurn(client);
  }

  private static holdDrain(client: EngineClient): void {
    const emit = client.emitReserved.bind(client);

    client.emitReserved = (event, ...values): unknown => {
      const data = client.transport.socket?.data;

      if (event !== FlowControl.drain || data?.isBehind !== true) return emit(event, ...values);

      data.whenDrained = (): void => {
        emit(FlowControl.drain);
      };

      return false;
    };
  }

  // One after the other: a listener of "drain" that sends the next message would call itself
  private static flushInTurn(client: EngineClient): void {
    const flush = client.flush.bind(client);
    let isFlushing = false;

    client.flush = (): void => {
      if (isFlushing) return;

      isFlushing = true;

      try {
        let buffer;

        do {
          buffer = client.writeBuffer;
          FlowControl.flushOnce(client, flush);
        } while (client.writeBuffer !== buffer && client.writeBuffer.length > 0);
      } finally {
        isFlushing = false;
      }
    };
  }

  private static flushOnce({ transport }: EngineClient, flush: () => void): void {
    const data = transport.socket?.data;

    if (data === undefined) {
      flush();

      return;
    }

    data.isFlushing = true;

    try {
      flush();
    } finally {
      data.isFlushing = false;
    }
  }
}
