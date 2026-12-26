import { AiModule, AiService } from '@nestjs/ai';
import { Body, Controller, HttpStatus, Module, Post, Req, Res } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';

import { streamText } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

import { TestApp } from './testing/test-app.ts';

type StreamResult = Awaited<ReturnType<MockLanguageModelV4['doStream']>>;
type StreamPart = StreamResult['stream'] extends ReadableStream<infer Part> ? Part : never;

interface TextReader {
  read(): Promise<{ readonly done: boolean; readonly value?: string | undefined }>;
}

// Ends the answer of the model only when the client has read its first word
let finish = Promise.withResolvers<void>();
let aborted = Promise.withResolvers<void>();

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};

async function* answer(prompt: string): AsyncGenerator<StreamPart> {
  yield { type: 'stream-start', warnings: [] };
  yield { type: 'text-start', id: '1' };
  yield { type: 'text-delta', id: '1', delta: 'Echo ' };
  await Promise.race([finish.promise, aborted.promise]);
  yield { type: 'text-delta', id: '1', delta: prompt };
  yield { type: 'text-end', id: '1' };
  yield { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage };
}

const model = new MockLanguageModelV4({
  doStream: ({ prompt, abortSignal }): Promise<StreamResult> => {
    abortSignal?.addEventListener('abort', () => {
      aborted.resolve();
    });

    const [part] = prompt.at(-1)?.content ?? [];

    const stream = new ReadableStream<StreamPart>({
      start: async (controller): Promise<void> => {
        for await (const word of answer(Object(part).text)) controller.enqueue(word);
        controller.close();
      },
    });

    return Promise.resolve({ stream });
  },
});

@Controller()
class ChatController {
  constructor(private readonly ai: AiService) {}

  @Post('chat')
  public async chat(
    @Body('prompt') prompt: string,
    @Req() request: object,
    @Res() response: object,
  ): Promise<void> {
    await this.ai
      .streamText({ prompt, caller: { request } })
      .pipeUIMessageStreamToResponse(Object(response));
  }

  // Without Nest's module, as the guide of the package shows it
  @Post('text')
  public text(@Body('prompt') prompt: string): Response {
    return streamText({ model, prompt }).toTextStreamResponse({
      status: HttpStatus.ACCEPTED,
    });
  }
}

@Module({
  imports: [AiModule.forRoot({ models: { default: model } })],
  controllers: [ChatController],
})
class ChatModule {}

// What has come by the time the client reads the text
const readUntil = async (reader: TextReader, text: string): Promise<string> => {
  let seen = '';

  while (!seen.includes(text)) {
    // oxlint-disable-next-line no-await-in-loop -- one part comes after another
    const { value, done } = await reader.read();

    if (done) break;
    seen += value ?? '';
  }

  return seen;
};

describe.each(TestApp.adapters)('ai and @nestjs/ai on %s', (_name, createAdapter) => {
  let app: INestApplication;
  let origin: string;

  const ask = (path: string, prompt: string, init: RequestInit = {}): Promise<Response> =>
    fetch(origin + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt }),
      ...init,
    });

  beforeAll(async () => {
    app = await TestApp.start(ChatModule, createAdapter());
    origin = await app.getUrl();
  });

  beforeEach(() => {
    finish = Promise.withResolvers();
    aborted = Promise.withResolvers();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['/chat', HttpStatus.OK, 'text/event-stream', 'data: [DONE]\n\n'],
    ['/text', HttpStatus.ACCEPTED, 'text/plain; charset=utf-8', 'cat'],
  ])('streams %s word by word up to its end', async (path, status, type, end) => {
    // Given
    const response = await ask(path, 'cat');
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();

    // When
    const first = await readUntil(reader, 'Echo ');

    finish.resolve();

    const last = await readUntil(reader, end);

    // Then
    expect([response.status, response.headers.get('content-type')]).toEqual([status, type]);
    expect(first).not.toContain('cat');
    expect(last).toContain('cat');
    expect(last).toEndWith(end);
    expect((await reader.read()).done).toBe(true);
  });

  it('stops the model when the client leaves', async () => {
    // Given
    const client = new AbortController();
    const response = await ask('/chat', 'cat', { signal: client.signal });

    await response.body?.getReader().read();

    // When
    client.abort();

    // Then
    await expect(aborted.promise).resolves.toBeUndefined();
  });

  it('keeps answers that run at once apart', async () => {
    // Given
    const prompts = Array.from({ length: 20 }, (_, index) => `cat-${index}`);
    const responses = await Promise.all(prompts.map((prompt) => ask('/text', prompt)));

    // When
    finish.resolve();

    const texts = await Promise.all(responses.map((response) => response.text()));

    // Then
    expect(texts).toEqual(prompts.map((prompt) => `Echo ${prompt}`));
  });
});
