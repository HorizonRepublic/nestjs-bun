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

interface ScenarioBase {
  readonly name: string;
  readonly group: string;

  /** One line for the report: what is done for each operation. */
  readonly about: string;

  /** The application that a target has to have. */
  readonly app: string;

  /** Packages that the scenario is about; their versions go into the report. */
  readonly packages: readonly string[];

  /** Whether the compiled executables take part too. */
  readonly isForExecutables?: boolean;
}

/** Requests at full speed, then at a fixed rate when there is one. */
export interface HttpScenario extends ScenarioBase {
  readonly kind: 'http';
  readonly request: LabRequest;
  readonly expected: LabExpectation;
  readonly connections: number;
  readonly pipelining: number;

  /** Requests per second for the latency; the same for every target, so far below the limit. */
  readonly rate?: number;
}

/** The time from the start of the process to its first right answer. */
export interface StartScenario extends ScenarioBase {
  readonly kind: 'start';
  readonly request: LabRequest;
  readonly expected: LabExpectation;
  readonly starts: number;
}

export type ClientProtocol = 'websocket' | 'socket.io' | 'events';

export type ClientAction = 'echo' | 'broadcast' | 'connect' | 'idle';

/** Clients that stay connected, or that come and go. */
export interface ClientScenario extends ScenarioBase {
  readonly kind: 'clients';
  readonly protocol: ClientProtocol;
  readonly action: ClientAction;
  readonly clients: number;
}

export type LabScenario = HttpScenario | StartScenario | ClientScenario;
