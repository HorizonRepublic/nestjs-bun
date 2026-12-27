import { UnknownLabNameError } from '../errors/unknown-lab-name.error.ts';
import type { LabScenario } from '../types/scenario.ts';
import type { LabTarget } from '../types/target.ts';

/** Every server that scenarios can be run on. */
export abstract class TargetCatalog {
  private static readonly nestFile = 'nest-main.js';
  private static readonly bareApps = [
    'core',
    'content',
    'events',
    'routes',
    'upload',
    'zod',
    'sqlite',
  ];

  public static readonly all: readonly LabTarget[] = [
    {
      name: 'bun-adapter',
      about: 'Nest on @nestjs-bun/platform',
      runtime: 'bun',
      file: TargetCatalog.nestFile,
      platform: 'bun',
    },
    {
      name: 'node-adapter',
      about: 'Nest on @nestjs/platform-node, on Bun',
      runtime: 'bun',
      file: TargetCatalog.nestFile,
      platform: 'node',
    },
    {
      name: 'express',
      about: 'Nest on @nestjs/platform-express, on Bun',
      runtime: 'bun',
      file: TargetCatalog.nestFile,
      platform: 'express',
    },
    {
      name: 'fastify',
      about: 'Nest on @nestjs/platform-fastify, on Bun',
      runtime: 'bun',
      file: TargetCatalog.nestFile,
      platform: 'fastify',
    },
    {
      name: 'node-adapter-nodejs',
      about: 'Nest on @nestjs/platform-node, on Node.js',
      runtime: 'node',
      file: TargetCatalog.nestFile,
      platform: 'node',
    },
    {
      name: 'express-nodejs',
      about: 'Nest on @nestjs/platform-express, on Node.js',
      runtime: 'node',
      file: TargetCatalog.nestFile,
      platform: 'express',
    },
    {
      name: 'fastify-nodejs',
      about: 'Nest on @nestjs/platform-fastify, on Node.js',
      runtime: 'node',
      file: TargetCatalog.nestFile,
      platform: 'fastify',
    },
    {
      name: 'bun-serve',
      about: 'Bun.serve without a framework, the ceiling',
      runtime: 'bun',
      file: 'bare-main.js',
      apps: [...TargetCatalog.bareApps, 'messages', 'rooms'],
    },
    {
      name: 'hono',
      about: 'Hono on Bun, without Nest',
      runtime: 'bun',
      file: 'hono-main.js',
      apps: [...TargetCatalog.bareApps, 'noop', 'noop-ten'],
    },
    {
      name: 'elysia',
      about: 'Elysia on Bun, without Nest',
      runtime: 'bun',
      file: 'elysia-main.js',
      apps: [...TargetCatalog.bareApps, 'noop', 'noop-ten'],
    },
    {
      name: 'executable-jit',
      about: 'Nest on @nestjs-bun/platform, bun build --compile',
      runtime: 'executable',
      file: 'executable-jit',
      apps: ['core'],
    },
    {
      name: 'executable-aot',
      about: 'Nest on @nestjs-bun/platform, bun build --compile --aot',
      runtime: 'executable',
      file: 'executable-aot',
      apps: ['core'],
    },
  ];

  public static find(name: string): LabTarget {
    const target = TargetCatalog.all.find((known) => known.name === name);

    if (target === undefined) {
      const names = TargetCatalog.all.map((known) => known.name);

      throw new UnknownLabNameError('target', name, names);
    }

    return target;
  }

  /** Why a target does not take part in a scenario, or null when it does. */
  public static explainAbsence(target: LabTarget, scenario: LabScenario): string | null {
    const hasApp = target.apps?.includes(scenario.app) ?? true;

    if (!hasApp) return 'has no such application, as the scenario is about Nest or its packages';

    if (target.runtime === 'executable' && scenario.isForExecutables !== true) {
      return 'executables take part only where compiling can make a difference';
    }

    return null;
  }
}
