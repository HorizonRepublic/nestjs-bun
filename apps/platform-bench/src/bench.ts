import type { BenchConfig } from '@repo/http-bench';
import { formatMarkdown, runBenchmark, summarize } from '@repo/http-bench';

import { InvalidBenchSettingError } from './errors/invalid-bench-setting.error.ts';

const readPositiveInteger = (name: string, fallback: number): number => {
  const value = process.env[name];

  if (value === undefined) return fallback;

  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new InvalidBenchSettingError(name, value, 'a whole number of 1 or more');
  }

  return parsed;
};

const readWrkDuration = (name: string, fallback: string): string => {
  const value = process.env[name] ?? fallback;

  if (!/^\d+[smh]$/.test(value)) {
    throw new InvalidBenchSettingError(name, value, 'a duration such as 8s');
  }

  return value;
};

const port = 4000;
const appDirectory = `${import.meta.dir}/..`;
const nest = (adapter: string): string[] => ['bun', 'src/main.ts', adapter, String(port)];

// Two wrk threads and 64 connections load one server; medians of rounds damp the noise
const config: BenchConfig = {
  port,
  workingDirectory: appDirectory,
  baseline: 'bun-raw',
  rounds: readPositiveInteger('ROUNDS', 3),
  warmup: '3s',
  duration: readWrkDuration('DURATION', '8s'),
  threads: 2,
  connections: 64,
  targets: [
    { name: 'bun-raw', command: ['bun', 'src/raw.ts', String(port)] },
    { name: 'bun', command: nest('bun') },
    { name: 'node', command: nest('node') },
    { name: 'express', command: nest('express') },
    { name: 'fastify', command: nest('fastify') },
  ],
  routes: [
    { name: 'GET /json', path: '/json' },
    { name: 'GET /users/42?q=abc', path: '/users/42?q=abc' },
    { name: 'POST /echo', path: '/echo', script: `${appDirectory}/scripts/post-echo.lua` },
  ],
};

const rows = summarize(await runBenchmark(config), config.baseline);

process.stdout.write(`${formatMarkdown(rows, config.baseline)}\n`);
