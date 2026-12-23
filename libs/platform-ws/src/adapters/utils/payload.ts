import type { WsPayload } from '../../types/message.ts';

/** Writes what an application sends the way Bun takes it. */
export abstract class Payload {
  /** Text goes out as text and bytes as bytes, unless told otherwise. */
  public static encode(message: WsPayload, isBinary?: boolean): string | Bun.BufferSource {
    if (typeof message === 'string') return isBinary ? Buffer.from(message) : message;
    if (ArrayBuffer.isView(message)) return isBinary === false ? Payload.decode(message) : message;

    if (message instanceof ArrayBuffer || message instanceof SharedArrayBuffer) {
      return isBinary === false ? Payload.decode(new Uint8Array(message)) : message;
    }

    return Payload.encode(JSON.stringify(message), isBinary);
  }

  public static measure(payload: string | Bun.BufferSource): number {
    return typeof payload === 'string' ? payload.length : payload.byteLength;
  }

  private static decode({ buffer, byteOffset, byteLength }: ArrayBufferView): string {
    return Buffer.from(buffer, byteOffset, byteLength).toString();
  }
}
