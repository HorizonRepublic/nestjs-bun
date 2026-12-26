import { Controller, Get, Header, Module } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import {
  AcceptLanguageLocaleResolver,
  CookieLocaleResolver,
  I18nLoader,
  I18nModule,
  I18nService,
  QueryLocaleResolver,
} from '@nestjs/i18n';
import type { I18nCatalogs } from '@nestjs/i18n';

import { Meeting } from './testing/meeting.ts';
import { TestApp } from './testing/test-app.ts';

const greetings = { en: 'Hello', de: 'Hallo', pl: 'Witaj' };
let meeting = new Meeting();

class GreetingLoader extends I18nLoader {
  public load(): I18nCatalogs {
    return Object.fromEntries(
      Object.entries(greetings).map(([locale, hello]) => [locale, { page: { hello } }]),
    );
  }
}

@Controller()
class GreetingController {
  constructor(private readonly i18n: I18nService) {}

  @Get('hello')
  @Header('Vary', 'X-Tenant')
  public async greet(): Promise<object> {
    await meeting.join();

    return { text: this.i18n.t('page.hello') };
  }

  @Get('stream')
  public async *stream(): AsyncGenerator<string> {
    yield this.i18n.t('page.hello');
    await meeting.join();
    yield this.i18n.t('page.hello');
  }
}

@Module({
  imports: [
    I18nModule.forRoot({
      loader: new GreetingLoader(),
      resolvers: [
        new QueryLocaleResolver(),
        new CookieLocaleResolver('locale'),
        new AcceptLanguageLocaleResolver(),
      ],
    }),
  ],
  controllers: [GreetingController],
})
class GreetingModule {}

describe.each(TestApp.adapters)('@nestjs/i18n on %s', (_name, createAdapter) => {
  let app: INestApplication;
  let origin: string;

  beforeAll(async () => {
    app = await TestApp.start(GreetingModule, createAdapter());
    origin = await app.getUrl();
  });

  beforeEach(() => {
    meeting = new Meeting();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['the header', '/hello', { 'accept-language': 'pl-PL,pl;q=0.9,en;q=0.8' }, 'pl'],
    ['a cookie', '/hello', { cookie: 'a=1; locale=de', 'accept-language': 'pl' }, 'de'],
    ['the query', '/hello?lang=de', { 'accept-language': 'pl' }, 'de'],
    ['nothing', '/hello', { 'accept-language': 'fr' }, 'en'],
  ] as const)('takes the language from %s', async (_source, path, headers, locale) => {
    // When
    const response = await fetch(origin + path, { headers });

    // Then
    expect(response.headers.get('content-language')).toBe(locale);
    expect(await response.json()).toEqual({ text: greetings[locale] });
  });

  it('adds to the Vary header of the handler', async () => {
    // When
    const vary = (await fetch(`${origin}/hello`)).headers.get('vary');

    // Then
    expect(vary?.toLowerCase().split(/, */)).toEqual(
      expect.arrayContaining(['x-tenant', 'accept-language', 'cookie']),
    );
  });

  it.each([
    ['an answer', '/hello', (text: string): string => JSON.stringify({ text })],
    ['a stream', '/stream', (text: string): string => text + text],
  ])('keeps the languages of requests that run at once apart in %s', async (_kind, path, build) => {
    // Given
    const locales = Array.from({ length: 7 }, () => ['en', 'de', 'pl'] as const).flat();

    meeting = new Meeting(locales.length);

    // When
    const texts = await Promise.all(
      locales.map(async (locale) => {
        const response = await fetch(origin + path, { headers: { 'accept-language': locale } });

        return response.text();
      }),
    );

    // Then
    expect(texts).toEqual(locales.map((locale) => build(greetings[locale])));
  });
});
