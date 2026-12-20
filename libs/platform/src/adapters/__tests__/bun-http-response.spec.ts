import { HttpStatus } from '@nestjs/common';

import { BunHttpResponse } from '../bun-http-response.ts';

describe('BunHttpResponse', () => {
  let sut: BunHttpResponse;

  beforeEach(() => {
    sut = new BunHttpResponse();
  });

  it('sends the status and headers it collected', async () => {
    // Given
    sut.statusCode = HttpStatus.CREATED;
    sut.setHeader('x-one', '1');
    sut.appendHeader('set-cookie', 'a=1');
    sut.appendHeader('set-cookie', 'b=2');

    // When
    sut.sendEmpty();

    // Then
    const response = await sut.takeResult();

    expect(response.status).toBe(HttpStatus.CREATED);
    expect(response.headers.get('x-one')).toBe('1');
    expect(response.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
  });

  it('reads and removes headers before the response is sent', () => {
    // Given
    sut.setHeader('x-one', '1');

    // When
    sut.removeHeader('x-one');

    // Then
    expect(sut.getHeader('x-one')).toBeNull();
  });

  it('sends bytes as application/octet-stream', async () => {
    // When
    sut.sendBytes(new Uint8Array([1, 2, 3]));

    // Then
    const response = await sut.takeResult();

    expect(response.headers.get('content-type')).toBe('application/octet-stream');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('keeps a content type set before a JSON reply', async () => {
    // Given
    sut.setHeader('content-type', 'application/problem+json');

    // When
    sut.sendJson({ title: 'Oops' });

    // Then
    const response = await sut.takeResult();

    expect(response.headers.get('content-type')).toBe('application/problem+json');
    expect(await response.json()).toEqual({ title: 'Oops' });
  });

  it('hands the response to a caller that started waiting before it was sent', async () => {
    // Given
    const pending = sut.takeResult();

    // When
    sut.sendText('late');

    // Then
    expect(await (await pending).text()).toBe('late');
  });

  it('keeps the first response when a handler sends twice', async () => {
    // Given
    sut.sendText('first');

    // When
    sut.sendText('second');

    // Then
    expect(sut.headersSent).toBe(true);
    expect(await (await sut.takeResult()).text()).toBe('first');
  });
});
