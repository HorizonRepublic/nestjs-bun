import * as z from 'zod';

import { LabContent } from '../content/lab-content.ts';
import type { ItemInput } from '../types/content.ts';

/** The types of Bun and Node.js know two different forms; this is what both have. */
interface SentForm {
  get(name: string): unknown;
}

/** What servers without Nest share: the same answers as those of the applications of Nest. */
export abstract class BareContent {
  public static readonly itemSchema: z.ZodType<ItemInput> = z.object({
    name: z.string(),
    tags: z.array(z.string()),
    n: z.int(),
  });

  public static readonly created = 201;
  public static readonly notFound = 404;
  public static readonly eventHeaders: Readonly<Record<string, string>> = {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
  };

  /** The body that Nest gives for a route that does not exist. */
  public static describeMissing(method: string, path: string): object {
    return {
      message: `Cannot ${method} ${path}`,
      error: 'Not Found',
      statusCode: BareContent.notFound,
    };
  }

  public static openEvents(): ReadableStream<string> {
    let timer: NodeJS.Timeout | undefined;
    let index = 0;

    return new ReadableStream<string>({
      start: (controller): void => {
        const send = (): void => {
          controller.enqueue(LabContent.formatEvent(index++));
        };

        controller.enqueue(LabContent.eventsStart);
        send();
        timer = setInterval(send, LabContent.eventIntervalMs);
      },
      cancel: (): void => {
        clearInterval(timer);
      },
    });
  }

  public static openParts(): ReadableStream<Uint8Array> {
    const parts = LabContent.streamParts();

    return new ReadableStream<Uint8Array>({
      pull: async (controller): Promise<void> => {
        const { done, value } = await parts.next();

        if (done === true) {
          controller.close();
        } else {
          controller.enqueue(value);
        }
      },
    });
  }

  public static async describeUpload(form: Promise<SentForm>): Promise<object> {
    const file = (await form).get('file');

    return file instanceof File ? { name: file.name, size: file.size } : {};
  }
}
