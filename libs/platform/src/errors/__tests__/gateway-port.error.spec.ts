import { GatewayPortError } from '../gateway-port.error.ts';

describe('GatewayPortError', () => {
  it('tells which port it is about', () => {
    // When
    const sut = new GatewayPortError(3001);

    // Then
    expect(sut.port).toBe(3001);
    expect(sut.name).toBe('GatewayPortError');
    expect(sut.message).toContain('Port 3001');
  });
});
