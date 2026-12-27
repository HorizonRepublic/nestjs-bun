/** One whole answer as it came. */
export interface CheckedAnswer {
  readonly status: number;
  readonly head: string;

  /** Without chunks, but still compressed when it was. */
  readonly body: Uint8Array;

  /** Everything that came, with the headers and the sizes of chunks. */
  readonly wireBytes: number;
}

/** Gets each answer once all of it is there; `head` is the status line with the headers. */
export type AnswerListener = (status: number, body: Uint8Array, head: string) => void;
