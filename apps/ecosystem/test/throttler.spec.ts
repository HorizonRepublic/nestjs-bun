import { Controller, Get, HttpStatus, Ip, Module, UseGuards } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import { TestApp } from './testing/test-app.ts';

@Controller()
class LimitedController {
  @Get('limited')
  @UseGuards(ThrottlerGuard)
  public answer(@Ip() address: string): string {
    return address;
  }
}

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 2 }])],
  controllers: [LimitedController],
})
class LimitedModule {}

describe.each(TestApp.adapters)('The throttler on %s', (_name, createAdapter) => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestApp.start(LimitedModule, createAdapter());
  });

  afterAll(async () => {
    await app.close();
  });

  it('counts the requests of a client and refuses those over the limit', async () => {
    // Given
    const url = `${await app.getUrl()}/limited`;

    // When
    const answers = [await fetch(url), await fetch(url), await fetch(url)];

    // Then
    expect(answers.map(({ status }) => status)).toEqual([
      HttpStatus.OK,
      HttpStatus.OK,
      HttpStatus.TOO_MANY_REQUESTS,
    ]);

    // The address is what it tells clients apart by
    expect(await answers[0]?.text()).toBe('127.0.0.1');
    expect(answers[1]?.headers.get('x-ratelimit-remaining')).toBe('0');
    expect(answers[2]?.headers.get('retry-after')).toBe('60');
  });
});
