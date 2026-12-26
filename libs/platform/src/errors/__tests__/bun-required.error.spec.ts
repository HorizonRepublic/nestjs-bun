import { BunRequiredError } from '../bun-required.error.ts';

describe('BunRequiredError', () => {
  it('tells how to start on Bun', () => {
    const sut = new BunRequiredError();

    expect(sut.message).toContain('bun src/main.ts');
    expect(sut.message).toContain('bun test');
  });
});
