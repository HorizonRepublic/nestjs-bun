import { Controller, Get, HttpStatus, Injectable, Module, Param } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

import { LoggerModule, PinoLogger } from 'nestjs-pino';

import { Crowd } from './testing/crowd.ts';
import { TestApp } from './testing/test-app.ts';

interface LogLine {
  readonly msg: string;
  readonly step?: string;
  readonly req: { readonly id: string; readonly url: string };
  readonly res?: { readonly statusCode: number };
}

const idHeader = 'x-request-id';
const crowd = new Crowd();

/** Keeps what the logger writes, and tells when an answer has its line. */
class LogStream {
  private waiting = new Map<string, PromiseWithResolvers<LogLine>>();
  public lines: LogLine[] = [];

  public clear(): void {
    this.waiting = new Map();
    this.lines = [];
  }

  public write(text: string): void {
    const line: LogLine = JSON.parse(text);

    this.lines.push(line);

    if (line.res !== undefined) this.expect(line.req.id).resolve(line);
  }

  public async waitForAnswer(id: string): Promise<LogLine> {
    return this.expect(id).promise;
  }

  private expect(id: string): PromiseWithResolvers<LogLine> {
    return this.waiting.getOrInsertComputed(id, () => Promise.withResolvers());
  }
}

// One for all applications, as the package keeps its first logger for the whole process
const log = new LogStream();

let entered = Promise.withResolvers<void>();
let released = Promise.withResolvers<void>();

@Injectable()
class StepService {
  constructor(private readonly logger: PinoLogger) {}

  public async run(step: string): Promise<void> {
    await crowd.gather();
    this.logger.info({ step }, 'step');
  }
}

@Controller()
class StepController {
  constructor(private readonly steps: StepService) {}

  @Get('steps/:step')
  public async run(@Param('step') step: string): Promise<string> {
    await this.steps.run(step);

    return step;
  }

  @Get('stuck')
  public async wait(): Promise<void> {
    entered.resolve();
    await released.promise;
  }

  @Get('broken')
  public break(): never {
    throw new TypeError('secret');
  }
}

@Module({
  imports: [
    LoggerModule.forRoot({
      pinoHttp: [{ genReqId: (request): string => String(request.headers[idHeader]) }, log],
    }),
  ],
  controllers: [StepController],
  providers: [StepService],
})
class StepModule {}

describe.each(TestApp.adapters)('nestjs-pino on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeEach(async () => {
    log.clear();
    entered = Promise.withResolvers();
    released = Promise.withResolvers();
    app = await TestApp.start(StepModule, createAdapter());
  });

  afterEach(async () => {
    released.resolve();
    await app.close();
  });

  it('writes the id of its request on each line of requests at once', async () => {
    // When
    await crowd.send(async (index) =>
      TestApp.get(app, `/steps/${index}`, { [idHeader]: `id ${index}` }),
    );

    // Then
    const steps = log.lines.filter(({ step }) => step !== undefined);

    expect(steps).toHaveLength(Crowd.size);
    expect(steps.map(({ req }) => req.id)).toEqual(steps.map(({ step }) => `id ${step}`));
  });

  it.each([
    ['/steps/a', HttpStatus.OK],
    ['/missing', HttpStatus.NOT_FOUND],
    ['/broken', HttpStatus.INTERNAL_SERVER_ERROR],
  ])('writes one line when %s is answered', async (url, status) => {
    // Given
    const id = `id of ${url}`;

    // When
    await (await TestApp.get(app, url, { [idHeader]: id })).text();
    await log.waitForAnswer(id);

    // A second line would be written before the one of the next request
    await (await TestApp.get(app, '/steps/b', { [idHeader]: 'next' })).text();
    await log.waitForAnswer('next');

    // Then
    const answers = log.lines.filter(({ req, res }) => req.id === id && res !== undefined);

    expect(answers).toHaveLength(1);
    expect(answers[0]).toMatchObject({ req: { url }, res: { statusCode: status } });
  });

  it('writes a line for a client that has left', async () => {
    // Given
    const client = new AbortController();

    const left = fetch(`${await app.getUrl()}/stuck`, {
      headers: { [idHeader]: 'left' },
      signal: client.signal,
    });

    await entered.promise;

    // When
    client.abort();

    // Then
    await expect(left).rejects.toThrow('aborted');
    expect(await log.waitForAnswer('left')).toMatchObject({ msg: 'request aborted' });
  });
});
