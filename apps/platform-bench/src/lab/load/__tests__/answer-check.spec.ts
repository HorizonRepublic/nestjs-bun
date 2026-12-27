import type { Server } from 'bun';

import { GreetingServer } from '../../testing/greeting-server.ts';
import type { LabExpectation } from '../../types/scenario.ts';
import { AnswerCheck } from '../answer-check.ts';

const expected: LabExpectation = {
  status: 200,
  headers: { 'content-type': 'text/plain' },
  body: GreetingServer.text,
};

describe('AnswerCheck', () => {
  let server: Server<undefined>;

  const check = async (answer: () => Response): Promise<string[]> => {
    server = GreetingServer.start(answer);

    const { host } = GreetingServer;
    const request = { method: 'GET', path: '/', headers: {} } as const;

    return AnswerCheck.compare(await AnswerCheck.ask(request, host, server.port ?? 0), expected);
  };

  afterEach(async () => {
    jest.restoreAllMocks();
    await server.stop(true);
  });

  it('accepts the right answer, however the charset is written', async () => {
    expect(await check(() => new Response(GreetingServer.text))).toEqual([]);
  });

  it('looks into a compressed body', async () => {
    // Given
    const headers = { 'content-encoding': 'gzip', 'content-type': 'text/plain' };

    // When / Then
    expect(await check(() => new Response(Bun.gzipSync(GreetingServer.text), { headers }))).toEqual(
      [],
    );
  });

  it('names all that is wrong', async () => {
    // When
    const problems = await check(() => Response.json({}, { status: 500 }));

    // Then
    expect(problems).toEqual([
      'the status is 500, not 200',
      expect.stringContaining('content-type is "application/json'),
      expect.stringContaining('the body of 2 bytes is wrong'),
    ]);
  });

  it('gives up a connection that never opens', async () => {
    // Given: as behind a firewall that drops packets
    server = GreetingServer.start();
    jest.spyOn(Bun, 'connect').mockReturnValue(Promise.withResolvers<never>().promise);

    // When
    const asking = AnswerCheck.ask(
      { method: 'GET', path: '/', headers: {} },
      GreetingServer.host,
      1,
      20,
    );

    // Then
    await expect(asking).rejects.toThrow('no answer in time');
  });

  it('fails when nobody listens', async () => {
    // Given
    server = GreetingServer.start();

    const port = server.port ?? 0;

    await server.stop(true);

    // When / Then
    await expect(
      AnswerCheck.ask({ method: 'GET', path: '/', headers: {} }, GreetingServer.host, port),
    ).rejects.toThrow(/connect/i);
  });
});
