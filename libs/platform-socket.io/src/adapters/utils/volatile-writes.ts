import type { VolatileClient, WriteOptions } from '../../types/engine.ts';

/** Leaves out volatile messages for a client that has not read the earlier ones, as engine.io does. */
export abstract class VolatileWrites {
  /** Why next to `transport.writable`: a message may fall behind between its own parts. */
  public static dropFor(client: VolatileClient): void {
    const write = client.write.bind(client);
    let current: WriteOptions | undefined;
    let isDropped = false;

    client.write = (data, options): unknown => {
      if (options?.volatile !== true) return write(data);

      // One message with binary data comes in parts, all with the same options: all go or none
      if (options !== current) {
        current = options;
        isDropped = VolatileWrites.isBehind(client);
      }

      return isDropped ? client : write(data);
    };
  }

  // Polling has no socket, and says itself whether it can take more
  private static isBehind({ transport }: VolatileClient): boolean {
    return (transport.socket?.getBufferedAmount() ?? 0) > 0;
  }
}
