import { SideInspector } from '../side-inspector.ts';

describe('SideInspector', () => {
  it('names the versions of the servers below the adapters', async () => {
    // When
    const { software: sut } = await SideInspector.inspect();

    // Then
    expect(sut.packages).toMatchObject({
      express: expect.stringMatching(/^\d+\.\d+/),
      fastify: expect.stringMatching(/^\d+\.\d+/),
      '@nestjs/core': expect.stringMatching(/^\d+\.\d+/),
    });
  });
});
