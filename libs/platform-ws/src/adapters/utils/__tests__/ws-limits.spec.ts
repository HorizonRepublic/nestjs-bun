import { WsLimits } from '../ws-limits.ts';

describe('WsLimits', () => {
  it('gives a slow client half a minute to catch up by default', () => {
    // Given
    const sut = new WsLimits({});

    // Then
    expect([sut.stalledBufferSize, sut.stalledTimeout]).toEqual([2 ** 23, 30_000]);
  });
});
