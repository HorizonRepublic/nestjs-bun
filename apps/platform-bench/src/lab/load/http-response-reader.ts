import { InvalidAnswerError } from '../errors/invalid-answer.error.ts';
import type { AnswerListener } from '../types/answer.ts';

/**
 * Cuts the bytes of a connection into answers of HTTP/1.1.
 *
 * Why: `fetch` hides how many bytes came and costs more than the servers that are measured.
 */
export class HttpResponseReader {
  private static readonly headEnd = '\r\n\r\n';
  private static readonly lineEnd = '\r\n';
  private static readonly contentLength = /\r\ncontent-length: *(\d+)/i;
  private static readonly chunked = /\r\ntransfer-encoding: *chunked/i;
  private static readonly statusStart = 9;
  private static readonly statusEnd = 12;
  private static readonly hexadecimal = 16;

  private pending: Buffer = Buffer.alloc(0);
  private head = '';
  private status = 0;

  // The body in progress: with a length it is filled in place, else its chunks are collected
  private body: Buffer | undefined;
  private filled = 0;
  private chunks: Buffer[] | undefined;
  private chunkLeft = 0;

  public constructor(private readonly listener: AnswerListener) {}

  public push(received: Buffer): void {
    let rest = this.pending.length === 0 ? received : Buffer.concat([this.pending, received]);
    let left = -1;

    this.pending = Buffer.alloc(0);

    // Each step takes what it can, until one waits for more
    while (rest.length > 0 && rest.length !== left) {
      left = rest.length;
      rest = this.readStep(rest);
    }

    // The buffer of the socket is used again, so what stays has to be a copy
    this.pending = rest.length === 0 ? rest : Buffer.from(rest);
  }

  private readStep(bytes: Buffer): Buffer {
    if (this.body !== undefined) return this.fillBody(this.body, bytes);

    if (this.chunks !== undefined) return this.readChunk(this.chunks, bytes);

    return this.readHead(bytes);
  }

  private readHead(bytes: Buffer): Buffer {
    const end = bytes.indexOf(HttpResponseReader.headEnd);

    if (end === -1) return bytes;

    const rest = bytes.subarray(end + HttpResponseReader.headEnd.length);

    this.head = bytes.toString('latin1', 0, end);

    this.status = Number(
      this.head.slice(HttpResponseReader.statusStart, HttpResponseReader.statusEnd),
    );

    const length = HttpResponseReader.contentLength.exec(this.head)?.[1];

    if (length !== undefined) return this.startBody(Number(length), rest);

    if (!HttpResponseReader.chunked.test(this.head)) {
      throw new InvalidAnswerError(`it has neither a length nor chunks: ${this.head}`);
    }

    this.chunks = [];

    return rest;
  }

  private startBody(length: number, rest: Buffer): Buffer {
    // The usual case: all of a small answer in one piece, so nothing is copied
    if (rest.length >= length) {
      this.listener(this.status, rest.subarray(0, length), this.head);

      return rest.subarray(length);
    }

    this.body = Buffer.allocUnsafe(length);
    this.filled = 0;

    return rest;
  }

  private fillBody(body: Buffer, bytes: Buffer): Buffer {
    const taken = bytes.copy(body, this.filled);

    this.filled += taken;

    if (this.filled === body.length) {
      this.body = undefined;
      this.listener(this.status, body, this.head);
    }

    return bytes.subarray(taken);
  }

  private readChunk(chunks: Buffer[], bytes: Buffer): Buffer {
    if (this.chunkLeft > 0) {
      const part = bytes.subarray(0, this.chunkLeft);

      chunks.push(Buffer.from(part));
      this.chunkLeft -= part.length;

      return bytes.subarray(part.length);
    }

    const { lineEnd, hexadecimal } = HttpResponseReader;

    // A chunk ends with an empty line of its own, which comes before the next size
    const start = chunks.length > 0 && bytes.indexOf(lineEnd) === 0 ? lineEnd.length : 0;
    const end = bytes.indexOf(lineEnd, start);

    if (end === -1) return bytes;

    const size = Number.parseInt(bytes.toString('latin1', start, end), hexadecimal);

    return size === 0 ? this.endChunks(chunks, bytes, end) : this.startChunk(bytes, end, size);
  }

  private startChunk(bytes: Buffer, sizeEnd: number, size: number): Buffer {
    if (Number.isNaN(size)) throw new InvalidAnswerError('the size of a chunk is no number');

    this.chunkLeft = size;

    return bytes.subarray(sizeEnd + HttpResponseReader.lineEnd.length);
  }

  private endChunks(chunks: Buffer[], bytes: Buffer, sizeEnd: number): Buffer {
    const end = sizeEnd + HttpResponseReader.headEnd.length;

    if (bytes.length < end) return bytes;

    this.chunks = undefined;
    this.listener(this.status, Buffer.concat(chunks), this.head);

    return bytes.subarray(end);
  }
}
