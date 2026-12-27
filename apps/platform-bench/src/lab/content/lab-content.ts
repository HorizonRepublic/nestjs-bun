import type { ItemInput, LabCat, LabEvent } from '../types/content.ts';

/**
 * Everything that servers answer and the load side expects.
 *
 * Why: both sides build it from here, so a check compares bytes and no fixture has to be copied.
 * Free of Nest and of packages, since bare servers load it too.
 */
export abstract class LabContent {
  public static readonly text = 'Hello, World!';
  public static readonly greeting: Readonly<Record<string, string>> = { hello: 'world' };

  public static readonly item: ItemInput = { name: 'bench', tags: ['a', 'b', 'c'], n: 42 };

  public static readonly fileName = 'one-megabyte.bin';
  public static readonly fileSize = 1_048_576;

  public static readonly streamPart: string = 'part of a stream'.repeat(256);
  public static readonly streamPartCount = 8;

  /** Nest opens a stream of events with an empty line. */
  public static readonly eventsStart = '\n';
  public static readonly eventIntervalMs = 1000;
  public static readonly routeCount = 200;
  public static readonly storedCats = 10_000;

  private static readonly listLength = 160;
  private static readonly largeItems = 1300;
  private static readonly byteValues = 251;

  /** About 10 KB as JSON. */
  public static buildList(): LabCat[] {
    return Array.from({ length: LabContent.listLength }, (_, index) => LabContent.buildCat(index));
  }

  public static buildCat(id: number): LabCat {
    return { id, name: `cat ${id}`, breed: 'Maine Coon', age: id % 20 };
  }

  /** Just under 100 KB as JSON, which is the most that Express reads by default. */
  public static buildLargeBody(): object {
    const items = Array.from({ length: LabContent.largeItems }, (_, index) => ({
      id: index,
      title: `item number ${index}`,
      price: index * 3,
      tags: ['first', 'second'],
    }));

    return { items };
  }

  /** The same bytes on every machine; no period of a power of two, so a shifted part shows. */
  public static buildFile(): Uint8Array {
    return Uint8Array.from(
      { length: LabContent.fileSize },
      (_, index) => index % LabContent.byteValues,
    );
  }

  /** Parts that come one turn of the event loop after the other. */
  public static async *streamParts(): AsyncGenerator<Uint8Array> {
    const part = new TextEncoder().encode(LabContent.streamPart);

    for (let sent = 0; sent < LabContent.streamPartCount; sent++) {
      // oxlint-disable-next-line no-await-in-loop -- the pause between parts is the point
      await new Promise((resolve) => {
        setImmediate(resolve);
      });

      yield part;
    }
  }

  /** The event number `index`, from 0. */
  public static buildEvent(index: number): LabEvent {
    return { tick: index };
  }

  /** What Nest writes for that event; bare servers have to write the same. */
  public static formatEvent(index: number): string {
    return `id: ${index + 1}\ndata: ${JSON.stringify(LabContent.buildEvent(index))}\n\n`;
  }

  public static buildRoutePath(index: number): string {
    return `section-${Math.floor(index / 10)}/entry-${index}`;
  }
}
