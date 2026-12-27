import { LabContent } from '../content/lab-content.ts';
import type { ClientJob, WorkerCounts } from '../types/load.ts';
import { LoadDriver } from './load-driver.ts';
import { LoadTally } from './load-tally.ts';

/** What one client of server-sent events has got so far. */
interface EventReceiver {
  readonly openedAt: number;
  text: string;
  isOpen: boolean;
}

/** Many clients that only listen to an event now and then. */
export class EventsLoad extends LoadDriver {
  private static readonly path = '/events';
  private static readonly openedAtOnce = 100;
  private static readonly msPerSecond = 1000;

  /** Timers of a busy server are late, and the latest event may still be on its way. */
  private static readonly keptEvents = 0.9;

  private readonly receivers: EventReceiver[] = [];

  public constructor(private readonly job: ClientJob) {
    super();
  }

  public async open(): Promise<void> {
    while (this.receivers.length < this.job.clients) {
      const missing = this.job.clients - this.receivers.length;
      const count = Math.min(EventsLoad.openedAtOnce, missing);

      // oxlint-disable-next-line no-await-in-loop -- the next ones wait for these on purpose
      const batch = await Promise.all(Array.from({ length: count }, async () => this.connect()));

      this.receivers.push(...batch);
    }
  }

  /** Counts the events that came meanwhile. */
  public async run(durationMs: number): Promise<WorkerCounts> {
    const tally = new LoadTally();
    const startedAt = performance.now();
    const before = this.countEvents();

    await Bun.sleep(durationMs);

    const received = this.countEvents() - before;
    const seconds = (performance.now() - startedAt) / EventsLoad.msPerSecond;

    return { ...tally.export(), operations: received, seconds };
  }

  /** Every client has to have the right events, in order, and as many as the time allows. */
  public override async finish(): Promise<readonly string[]> {
    const problems = new Set<string>();

    // The last event may be on its way
    await Bun.sleep(LabContent.eventIntervalMs);

    for (const { text, isOpen, openedAt } of this.receivers) {
      const count = EventsLoad.countEnds(text);
      const events = Array.from({ length: count }, (_, index) => LabContent.formatEvent(index));

      if (!isOpen) problems.add('the server ended a stream of events');

      if (count < EventsLoad.countDue(openedAt)) problems.add('a client got too few events');

      if (text !== `${LabContent.eventsStart}${events.join('')}`) {
        problems.add('a client got wrong events');
      }
    }

    return [...problems];
  }

  /** The first event comes at once, then one in each interval. */
  private static countDue(openedAt: number): number {
    const intervals = Math.floor((performance.now() - openedAt) / LabContent.eventIntervalMs);

    return Math.floor((intervals + 1) * EventsLoad.keptEvents);
  }

  private async connect(): Promise<EventReceiver> {
    const { host, port } = this.job;
    const { body } = await fetch(`http://${host}:${port}${EventsLoad.path}`);
    const receiver: EventReceiver = { openedAt: performance.now(), text: '', isOpen: true };

    if (body === null) throw new TypeError('The stream of events has no body.');

    const first = Promise.withResolvers<void>();

    void EventsLoad.listen(body, receiver, first.resolve);
    await first.promise;

    return receiver;
  }

  private static async listen(
    body: ReadableStream<Uint8Array>,
    receiver: EventReceiver,
    onFirst: () => void,
  ): Promise<void> {
    const decoder = new TextDecoder();

    try {
      for await (const part of body) {
        receiver.text += decoder.decode(part, { stream: true });
        onFirst();
      }
    } catch {
      // A reset is one way to end a stream, which finish() reports
    }

    receiver.isOpen = false;
    onFirst();
  }

  private countEvents(): number {
    return this.receivers.reduce((sum, { text }) => sum + EventsLoad.countEnds(text), 0);
  }

  private static countEnds(text: string): number {
    return text.split('\n\n').length - 1;
  }
}
