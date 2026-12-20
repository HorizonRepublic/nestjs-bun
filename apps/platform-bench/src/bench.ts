import type { BenchConfig } from '@repo/http-bench';
import { BenchReport, BenchRunner } from '@repo/http-bench';

import { InvalidBenchSettingError } from './errors/invalid-bench-setting.error.ts';
import { formatListenAddress } from './listen-address.ts';
import type { ListenAddress } from './types/listen-address.ts';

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

// Every server listens here; this is the only place the address is written
const listenAddress: ListenAddress = { host: '127.0.0.1', port: 4000 };
const addressArgs = formatListenAddress(listenAddress);
const appDirectory = `${import.meta.dir}/..`;
const nest = (adapter: string): string[] => ['bun', 'src/main.ts', adapter, ...addressArgs];

// Two wrk threads and 64 connections load one server; medians of rounds damp the noise
const config: BenchConfig = {
  ...listenAddress,
  workingDirectory: appDirectory,
  baseline: 'bun-raw',
  rounds: readPositiveInteger('ROUNDS', 3),
  warmup: '3s',
  duration: readWrkDuration('DURATION', '8s'),
  threads: 2,
  connections: 64,
  targets: [
    { name: 'bun-raw', command: ['bun', 'src/raw.ts', ...addressArgs] },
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

const samples = await BenchRunner.run(config);
const rows = BenchReport.summarize(samples, config.baseline);

process.stdout.write(`${BenchReport.formatMarkdown(rows, config.baseline)}\n`);
