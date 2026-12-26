import { Meeting } from './meeting.ts';

/** Sends requests that are all in their handlers at once, so that a shared context would show. */
export class Crowd {
  public static readonly size = 100;

  private meeting = new Meeting();

  public async send<Answer>(
    ask: (index: number) => Promise<Answer>,
    size: number = Crowd.size,
  ): Promise<Answer[]> {
    this.meeting = new Meeting(size);

    try {
      return await Promise.all(Array.from({ length: size }, async (_, index) => ask(index)));
    } finally {
      this.meeting = new Meeting();
    }
  }

  /** Called by the handler: goes on when every request of the crowd is here. */
  public async gather(): Promise<void> {
    await this.meeting.join();
  }
}
