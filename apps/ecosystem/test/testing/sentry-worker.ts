import type { SentryCommand, SentryEvent, SentryMessage, SentrySpan } from '../types/sentry.ts';

/** An application with Sentry in a worker, as Sentry changes modules for the rest of a process. */
export class SentryWorker {
  /** So many requests to `/orders/:id` have to come before one of them goes on. */
  public static readonly crowd = 20;

  private readonly worker = new Worker(new URL('sentry-app.ts', import.meta.url), {
    preload: [Bun.fileURLToPath(import.meta.resolve('@sentry/bun/import'))],
  });

  private readonly events: SentryEvent[] = [];
  private readonly spans: SentrySpan[] = [];
  private answer: PromiseWithResolvers<SentryMessage> = Promise.withResolvers<SentryMessage>();

  constructor() {
    this.worker.addEventListener('message', ({ data }: MessageEvent<SentryMessage>) => {
      if (typeof data === 'object' && 'envelope' in data) this.read(data.envelope);
      else this.answer.resolve(data);
    });

    this.worker.addEventListener('error', ({ message }) => {
      this.answer.reject(new Error(message));
    });
  }

  /** Answers with the origin of the application. */
  public async start(adapter: string): Promise<string> {
    const { origin } = Object(await this.send({ adapter }));

    return origin;
  }

  /** The errors told to Sentry since the last call. */
  public async takeEvents(): Promise<SentryEvent[]> {
    await this.send('flush');

    return this.events.splice(0);
  }

  /** The spans of a trace, once its request has ended, which may be after its answer has come. */
  public async waitForTrace(id: string): Promise<SentrySpan[]> {
    const isOver = ({ trace_id: trace, is_segment: isSegment }: SentrySpan): boolean =>
      trace === id && isSegment;

    // oxlint-disable-next-line no-await-in-loop -- until the request has ended
    while (!this.spans.some(isOver)) await this.send('flush');

    return this.spans.filter(({ trace_id: trace }) => trace === id);
  }

  public stop(): void {
    this.worker.terminate();
  }

  private send(command: SentryCommand): Promise<SentryMessage> {
    this.answer = Promise.withResolvers();
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker, not a window
    this.worker.postMessage(command);

    return this.answer.promise;
  }

  // An envelope has a line for itself, and then two for each item: its type and the item
  private read(envelope: string): void {
    const [, { type }, item] = envelope.split('\n').map((line) => Object(JSON.parse(line)));

    if (type === 'event') this.events.push(item);
    if (type === 'span') this.spans.push(...item.items);
  }
}
