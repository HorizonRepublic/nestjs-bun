import type { HttpJob, WorkerCounts } from '../types/load.ts';
import { HttpConnection } from './http-connection.ts';
import { LoadDriver } from './load-driver.ts';
import { LoadTally } from './load-tally.ts';

/** A connection with the moments from which its open requests are measured, oldest first. */
interface Lane {
  readonly connection: HttpConnection;
  readonly since: number[];
}

/**
 * The same request over many connections, with each answer compared in full.
 *
 * - without a rate: the next request follows an answer, which finds the highest throughput
 * - with a rate: requests are due at fixed moments, and latency counts from that moment, also
 *   while no connection is free; so a server that stalls cannot hide it
 */
export class HttpLoad extends LoadDriver {
  private static readonly msPerSecond = 1000;

  private lanes: Lane[] = [];
  private readonly idleLanes: Lane[] = [];

  // Requests that are due and have no free connection yet
  private readonly waiting: number[] = [];
  private tally = new LoadTally();
  private deadline = 0;
  private openRequests = 0;
  private isSending = false;
  private settled = Promise.withResolvers<void>();

  public constructor(private readonly job: HttpJob) {
    super();
  }

  public async open(): Promise<void> {
    this.lanes = await Promise.all(
      Array.from({ length: this.job.connections }, async () => this.openLane()),
    );
  }

  public async run(durationMs: number): Promise<WorkerCounts> {
    const { rate, pipelining } = this.job;

    this.tally = new LoadTally();
    this.settled = Promise.withResolvers();
    this.openRequests = 0;
    this.deadline = performance.now() + durationMs;
    this.reportMissing();

    if (rate === null) {
      for (const lane of this.lanes) {
        for (let depth = 0; depth < pipelining; depth++) this.send(lane, performance.now());
      }
    } else {
      this.idleLanes.push(...this.lanes);
      this.isSending = true;
      await this.sendAtRate(rate, durationMs);
      this.isSending = false;
      this.settleWhenDone();
    }

    const isInTime = await LoadDriver.waitWithin(
      this.settled.promise,
      this.deadline - performance.now() + LoadDriver.graceMs,
    );

    if (!isInTime) {
      const unanswered = this.openRequests + this.waiting.length;

      this.tally.fail(`${unanswered} requests got no answer`, unanswered);
    }

    this.idleLanes.length = 0;
    this.waiting.length = 0;

    return this.tally.export(this.deadline);
  }

  /** With fewer connections than asked for, a phase would show a slower server than there is. */
  private reportMissing(): void {
    const missing = this.job.connections - this.lanes.length;

    if (missing > 0) this.tally.fail(`${missing} connections were lost before the load`, missing);
  }

  private async openLane(): Promise<Lane> {
    const since: number[] = [];

    const connection = new HttpConnection(
      this.job.request,
      (status, body) => {
        this.receive(lane, status, body);
      },
      (reason) => {
        this.lose(lane, reason);
      },
    );

    const lane: Lane = { connection, since };

    await connection.open(this.job.host, this.job.port);

    return lane;
  }

  private send(lane: Lane, since: number): void {
    this.openRequests++;
    lane.since.push(since);
    lane.connection.send();
  }

  /** Turns the event loop without a pause: timers are late by a millisecond and more. */
  private async sendAtRate(rate: number, durationMs: number): Promise<void> {
    const startedAt = this.deadline - durationMs;
    const planned = Math.floor((rate * durationMs) / HttpLoad.msPerSecond);
    let sent = 0;

    while (sent < planned) {
      const elapsed = performance.now() - startedAt;
      const due = Math.min(planned, Math.floor((elapsed * rate) / HttpLoad.msPerSecond) + 1);

      for (; sent < due; sent++) {
        this.dispatch(startedAt + (sent * HttpLoad.msPerSecond) / rate);
      }

      // oxlint-disable-next-line no-await-in-loop -- answers are read between two looks
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
    }
  }

  private dispatch(dueAt: number): void {
    // The one that rested longest: servers close a connection that is silent for some seconds
    const lane = this.idleLanes.shift();

    if (lane === undefined) {
      this.waiting.push(dueAt);
    } else {
      this.send(lane, dueAt);
    }
  }

  private receive(lane: Lane, status: number, body: Uint8Array): void {
    const since = lane.since.shift();

    this.openRequests--;

    if (since === undefined) {
      this.tally.fail('an answer came that nobody asked for');
    } else if (status !== this.job.expectedStatus) {
      this.tally.fail(`an answer had the status ${status}`);
    } else if (Buffer.compare(body, this.job.expectedBody) === 0) {
      this.countAnswer(since);
    } else {
      this.tally.fail('an answer had another body than before the load');
    }

    this.goOn(lane);
  }

  private countAnswer(since: number): void {
    const isInTime = performance.now() <= this.deadline;

    if (isInTime) {
      this.tally.succeed(since);
    } else if (this.job.rate !== null) {
      // It was due before the end, so its latency counts, but the server did not keep the rate
      this.tally.succeed(since, 0);
    }
  }

  private goOn(lane: Lane): void {
    if (this.job.rate === null) {
      if (performance.now() < this.deadline) this.send(lane, performance.now());
    } else {
      const dueAt = this.waiting.shift();

      if (dueAt === undefined) {
        this.idleLanes.push(lane);
      } else {
        this.send(lane, dueAt);
      }
    }

    this.settleWhenDone();
  }

  private lose(lane: Lane, reason: string): void {
    const lost = lane.since.length;
    const idleAt = this.idleLanes.indexOf(lane);

    this.openRequests -= lost;
    lane.since.length = 0;
    this.lanes = this.lanes.filter((other) => other !== lane);

    if (idleAt !== -1) this.idleLanes.splice(idleAt, 1);

    this.tally.fail(reason, Math.max(1, lost));
    this.settleWhenDone();
  }

  private settleWhenDone(): void {
    const isDone = !this.isSending && this.openRequests === 0 && this.waiting.length === 0;

    if (isDone) this.settled.resolve();
  }
}
