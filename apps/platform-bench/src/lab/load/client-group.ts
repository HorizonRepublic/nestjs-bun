import type { ClientJob } from '../types/load.ts';
import { MessageClient } from './message-client.ts';

/** Many clients of one gateway, opened a few at a time so that the server can accept them. */
export abstract class ClientGroup {
  private static readonly openedAtOnce = 100;

  public static async open({ host, port, protocol, clients }: ClientJob): Promise<MessageClient[]> {
    if (protocol === 'events') throw new TypeError('Events have clients of their own: EventsLoad.');

    const opened: MessageClient[] = [];

    while (opened.length < clients) {
      const count = Math.min(ClientGroup.openedAtOnce, clients - opened.length);
      const batch = Array.from({ length: count }, () => new MessageClient(host, port, protocol));

      // oxlint-disable-next-line no-await-in-loop -- the next ones wait for these on purpose
      await Promise.all(batch.map(async (client) => client.waitUntilOpen()));
      opened.push(...batch);
    }

    return opened;
  }
}
