import { JsonDepth } from '@nestjs-bun/platform/internal';

import type { IoServer } from '../types/options.ts';

/** What Socket.IO makes for each client, to read its packets. */
interface PacketDecoder {
  add(packet: unknown): void;
}

type DecoderClass = new (...args: never[]) => PacketDecoder;

/**
 * Refuses packets whose JSON is nested too deep, as one that is broken: the client is let go.
 *
 * Why here: the decoder is the last to see the text, and the parser of a server is an option.
 */
export abstract class PacketGuard {
  private static readonly parserProperty = '_parser';

  // The type, the number of attachments, the namespace and the id stand before the JSON. As loose as
  // the decoder, which takes a space for a digit: a quote in a namespace must not hide what follows
  private static readonly head = /^[^](?:[\d\s]*-)?(?:\/[^,]*,?)?[\d\s]*/;

  /** Has to be called before the first client comes. */
  public static protect(server: IoServer): void {
    const parser: unknown = Reflect.get(server, PacketGuard.parserProperty);
    const { Decoder: decoder }: { Decoder?: unknown } = Object(parser);

    if (!PacketGuard.isDecoder(decoder)) return;

    const guarded = class extends decoder {
      public override add(packet: unknown): void {
        PacketGuard.check(packet);
        super.add(packet);
      }
    };

    Reflect.set(
      server,
      PacketGuard.parserProperty,
      Object.create(Object(parser), { Decoder: { value: guarded } }),
    );
  }

  private static isDecoder(value: unknown): value is DecoderClass {
    return typeof value === 'function';
  }

  private static check(packet: unknown): void {
    if (typeof packet !== 'string') return;

    const start = PacketGuard.head.exec(packet)?.[0].length ?? 0;

    if (JsonDepth.isExceeded(packet, start)) throw new SyntaxError(JsonDepth.refusal);
  }
}
