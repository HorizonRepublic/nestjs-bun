import { HttpStatus } from '@nestjs/common';

import { ProcessStats } from '@repo/http-bench';

import { ExampleServer } from '../src/testing/example-server.ts';
import type { RunningExample } from '../src/types/running-example.ts';

describe.each([
  ['JIT', ExampleServer.jitCommand],
  ['AOT', ExampleServer.aotCommand],
])('The example app on %s', (mode, command) => {
  let example: RunningExample;

  beforeAll(async () => {
    example = await ExampleServer.start(command);

    // Recorded for the design targets (startup <= 25 ms, idle RSS <= 35 MB), not asserted
    const rssMb = await ProcessStats.readRssMb(example.pid);

    process.stderr.write(
      `${mode}: first answer after ${example.startupMs.toFixed(0)} ms, RSS ${rssMb.toFixed(0)} MB\n`,
    );
  });

  afterAll(async () => {
    await example.stop();
  });

  it('answers JSON', async () => {
    // When
    const response = await fetch(`${example.origin}/json`);

    // Then
    expect(response.status).toBe(HttpStatus.OK);
    expect(await response.json()).toEqual({ hello: 'world' });
  });

  it('passes route parameters and the query string', async () => {
    // When
    const response = await fetch(`${example.origin}/users/7?q=bun`);

    // Then
    expect(await response.json()).toEqual({ id: '7', q: 'bun' });
  });

  it('echoes a JSON body', async () => {
    // When
    const response = await fetch(`${example.origin}/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ a: 1 }),
    });

    // Then
    expect(response.status).toBe(HttpStatus.CREATED);
    expect(await response.json()).toEqual({ a: 1 });
  });

  it('redirects', async () => {
    // When
    const response = await fetch(`${example.origin}/docs`, { redirect: 'manual' });

    // Then
    expect(response.status).toBe(HttpStatus.FOUND);
    expect(response.headers.get('location')).toBe('https://docs.nestjs.com');
  });

  it("answers an unknown route with Nest's 404", async () => {
    // When
    const response = await fetch(`${example.origin}/missing`);

    // Then
    expect(response.status).toBe(HttpStatus.NOT_FOUND);
    expect(await response.json()).toMatchObject({ statusCode: HttpStatus.NOT_FOUND });
  });

  it('answers malformed JSON with 400', async () => {
    // When
    const response = await fetch(`${example.origin}/echo`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });

    // Then
    expect(response.status).toBe(HttpStatus.BAD_REQUEST);
  });
});
