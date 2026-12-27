import type { Server } from 'bun';

import { LabContent } from '../../content/lab-content.ts';
import { BareContent } from '../../servers/bare-content.ts';
import { GreetingServer } from '../../testing/greeting-server.ts';
import { EventsLoad } from '../events-load.ts';

const listen = async (server: Server<undefined>): Promise<readonly string[]> => {
  const sut = new EventsLoad({
    kind: 'clients',
    host: GreetingServer.host,
    port: server.port ?? 0,
    protocol: 'events',
    action: 'idle',
    clients: 2,
    maxConnections: 2,
  });

  await sut.open();
  await sut.run(LabContent.eventIntervalMs);

  return sut.finish();
};

describe('EventsLoad', () => {
  let server: Server<undefined>;

  afterEach(async () => {
    await server.stop(true);
  });

  it('accepts a server that sends every event', async () => {
    // Given
    server = GreetingServer.start(() => new Response(BareContent.openEvents()));

    // When / Then
    expect(await listen(server)).toEqual([]);
  });

  it('refuses a server that goes silent after the first event', async () => {
    // Given
    server = GreetingServer.start(
      () =>
        new Response(
          new ReadableStream<string>({
            start: (controller): void => {
              controller.enqueue(`${LabContent.eventsStart}${LabContent.formatEvent(0)}`);
            },
          }),
        ),
    );

    // When / Then
    expect(await listen(server)).toEqual(['a client got too few events']);
  });
});
