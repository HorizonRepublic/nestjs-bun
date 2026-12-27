import { InvalidAnswerError } from '../../errors/invalid-answer.error.ts';
import { HttpResponseReader } from '../http-response-reader.ts';

const plain = 'HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello';

const chunked =
  'HTTP/1.1 201 Created\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\nA\r\n0123456789\r\n0\r\n\r\n';

const read = (text: string, partLength: number): string[] => {
  const answers: string[] = [];
  const bytes = Buffer.from(text);

  const sut = new HttpResponseReader((status, body) => {
    answers.push(`${status} ${Buffer.from(body).toString()}`);
  });

  for (let start = 0; start < bytes.length; start += partLength) {
    sut.push(bytes.subarray(start, start + partLength));
  }

  return answers;
};

describe('HttpResponseReader', () => {
  it.each([1, 2, 3, 7, 1000])('cuts answers out of parts of %d bytes', (partLength) => {
    expect(read(`${plain}${chunked}${chunked}${plain}`, partLength)).toEqual([
      '200 hello',
      '201 abc0123456789',
      '201 abc0123456789',
      '200 hello',
    ]);
  });

  it('reads an answer without a body', () => {
    expect(read('HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\n\r\n', 1000)).toEqual(['404 ']);
  });

  it('does not count an answer that is not whole', () => {
    expect(read(plain.slice(0, -1), 1000)).toEqual([]);
  });

  it('refuses an answer that does not say where it ends', () => {
    expect(() => read('HTTP/1.1 200 OK\r\n\r\nhello', 1000)).toThrow(InvalidAnswerError);
  });

  it('refuses a chunk without a size', () => {
    expect(() => read('HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\n\r\nzz\r\n', 1000)).toThrow(
      InvalidAnswerError,
    );
  });
});
