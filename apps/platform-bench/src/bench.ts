import type { BenchConfig } from '@repo/http-bench';
import { BenchReport, BenchRunner } from '@repo/http-bench';

import { BenchSettings } from './bench-settings.ts';
import { ListenAddressArgs } from './listen-address.ts';
import type { ListenAddress } from './types/listen-address.ts';

// Every server listens here; this is the only place the address is written
const listenAddress: ListenAddress = { host: '127.0.0.1', port: 4000 };
const addressArgs = ListenAddressArgs.format(listenAddress);
const appDirectory = `${import.meta.dir}/..`;
const nest = (adapter: string): string[] => ['bun', 'src/main.ts', adapter, ...addressArgs];

// Two wrk threads and 64 connections load one server; medians of rounds damp the noise
const config: BenchConfig = {
  ...listenAddress,
  workingDirectory: appDirectory,
  baseline: 'bun-raw',
  rounds: BenchSettings.readPositiveInteger('ROUNDS', 3),
  warmup: '3s',
  duration: BenchSettings.readWrkDuration('DURATION', '8s'),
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
