import type { QueueSocket } from '../../types/socket.ts';
import { MessageQueue } from '../message-queue.ts';
import { WsLimits } from '../utils/ws-limits.ts';

describe('MessageQueue', () => {
  const socket = {
    readyState: 1,
    send: jest.fn(() => 1),
    getBufferedAmount: jest.fn(() => 0),
    ping: jest.fn(() => 1),
    pause: jest.fn(),
    resume: jest.fn(),
  } satisfies QueueSocket;

  let sut: MessageQueue;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    sut = new MessageQueue(socket, new WsLimits({}).parse, 1);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('pings a client it does not read from, as only that tells whether it is there', () => {
    // When
    sut.hold();
    jest.advanceTimersByTime(11_000);

    // Then
    expect(socket.ping).toHaveBeenCalledTimes(2);
    sut.release();
    jest.advanceTimersByTime(11_000);
    expect(socket.ping).toHaveBeenCalledTimes(2);
  });

  it('pings no client that has left', () => {
    // Given
    sut.hold();

    // When
    sut.abandon();
    jest.advanceTimersByTime(11_000);

    // Then
    expect(socket.ping).not.toHaveBeenCalled();
  });

  it('reads on only when a client has read most of what waits for it', () => {
    // Given
    const mebibyte = 2 ** 20;

    socket.getBufferedAmount.mockReturnValueOnce(3 * mebibyte).mockReturnValueOnce(2 * mebibyte);
    sut.checkBuffer();

    // When: a part of it is out
    sut.checkBuffer();

    // Then
    expect(socket.pause).toHaveBeenCalledTimes(1);
    expect(socket.resume).not.toHaveBeenCalled();
    sut.checkBuffer();
    expect(socket.resume).toHaveBeenCalledTimes(1);
  });
});
