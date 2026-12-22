import type { WsPayload } from '../../types/message.ts';

/** Writes what an application sends the way Bun takes it. */
export abstract class Payload {
  public static encode(message: WsPayload, isBinary = true): string | Bun.BufferSource {
    if (typeof message === 'string') return message;
    if (ArrayBuffer.isView(message)) return isBinary ? message : Payload.decode(message);

    if (message instanceof ArrayBuffer || message instanceof SharedArrayBuffer) {
      return isBinary ? message : Payload.decode(new Uint8Array(message));
    }

    return JSON.stringify(message);
  }

  private static decode({ buffer, byteOffset, byteLength }: ArrayBufferView): string {
    return Buffer.from(buffer, byteOffset, byteLength).toString();
  }
}
