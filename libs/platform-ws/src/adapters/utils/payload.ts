import { InvalidMessageError } from '../../errors/invalid-message.error.ts';
import type { WsPayload } from '../../types/message.ts';

/** Writes what an application sends the way Bun takes it. */
export abstract class Payload {
  private static readonly empty: Bun.BufferSource = new Uint8Array(0);

  /** Text goes out as text and bytes as bytes, unless told otherwise. */
  public static encode(message: WsPayload, isBinary?: boolean): string | Bun.BufferSource {
    if (typeof message === 'string') return isBinary ? Buffer.from(message) : message;
    if (ArrayBuffer.isView(message)) return isBinary === false ? Payload.decode(message) : message;

    if (message instanceof ArrayBuffer || message instanceof SharedArrayBuffer) {
      return isBinary === false ? Payload.decode(new Uint8Array(message)) : message;
    }

    // As JSON it would lose its content
    if (Object(message) instanceof Blob) throw new InvalidMessageError();

    return Payload.encodeJson(message, isBinary);
  }

  // JSON has nothing for undefined or a function; the "ws" package sends an empty message then, and for null
  private static encodeJson(message: unknown, isBinary?: boolean): string | Bun.BufferSource {
    const text: unknown = message === null ? undefined : JSON.stringify(message);

    if (typeof text === 'string') return isBinary ? Buffer.from(text) : text;

    return isBinary === false ? '' : Payload.empty;
  }

  public static measure(payload: string | Bun.BufferSource): number {
    return typeof payload === 'string' ? payload.length : payload.byteLength;
  }

  private static decode({ buffer, byteOffset, byteLength }: ArrayBufferView): string {
    return Buffer.from(buffer, byteOffset, byteLength).toString();
  }
}
