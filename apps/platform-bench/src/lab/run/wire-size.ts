import type { HttpJob, LoadOutcome } from '../types/load.ts';

/**
 * Holds the bytes that came against those of the checked answer.
 *
 * Why: wrk looks at the status only, and an answer with half of its body would be a fast one.
 */
export abstract class WireSize {
  /** Chunks may be cut in another way, and dates may differ by a character. */
  private static readonly tolerance = 0.02;

  public static compare(
    { receivedBytes, operations }: LoadOutcome,
    answerBytes: number,
    { connections, pipelining }: HttpJob,
  ): string[] {
    if (receivedBytes === null) return [];

    const expected = operations * answerBytes;

    // Answers that were on their way at the end are among the bytes, but not counted
    const underway = connections * pipelining * answerBytes;
    const allowed = expected * WireSize.tolerance;
    const isTooLittle = receivedBytes < expected - allowed;
    const isTooMuch = receivedBytes > expected + allowed + underway;

    return isTooLittle || isTooMuch
      ? [
          `${receivedBytes} bytes came for ${operations} answers of ${answerBytes} bytes, so not all were right`,
        ]
      : [];
  }
}
