/** One request of a scenario; the body is sent as it is. */
export interface LabRequest {
  readonly method: 'GET' | 'POST';
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string | Uint8Array;
}

/** What an answer has to be, before and after each measurement. */
export interface LabExpectation {
  readonly status: number;

  /** Values of headers; of `content-type` only the media type counts. */
  readonly headers: Readonly<Record<string, string>>;

  /** The whole body after decompression, byte for byte. */
  readonly body: string | Uint8Array;
}

export type ClientProtocol = 'websocket' | 'socket.io' | 'events';

export type ClientAction = 'echo' | 'broadcast' | 'connect' | 'idle';
