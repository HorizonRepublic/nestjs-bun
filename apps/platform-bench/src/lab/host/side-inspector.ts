import { readFile, realpath } from 'node:fs/promises';
import { availableParallelism, cpus, release, totalmem } from 'node:os';
import { join } from 'node:path';

import { ServerBuild } from '../build/server-build.ts';
import type { MachineReport, SideReport, SoftwareReport } from '../types/result.ts';
import { LocalChanges } from './local-changes.ts';
import { NodeBinary } from './node-binary.ts';

/** Finds out what decides about numbers on this machine; never its name or address. */
export abstract class SideInspector {
  private static readonly unknown = 'unknown';
  private static readonly bytesPerMegabyte = 1_048_576;
  private static readonly workspacePrefix = 'workspace:';

  /** What runs below an adapter comes with it, and is no dependency of ours. */
  private static readonly servers = [
    ['express', '@nestjs/platform-express'],
    ['fastify', '@nestjs/platform-fastify'],
  ] as const;

  public static async inspect(): Promise<SideReport> {
    const [machine, software] = await Promise.all([
      SideInspector.inspectMachine(),
      SideInspector.inspectSoftware(),
    ]);

    return { machine, software };
  }

  private static async inspectMachine(): Promise<MachineReport> {
    const { unknown } = SideInspector;

    return {
      system: await SideInspector.readSystemName(),
      kernel: release(),
      architecture: process.arch,
      cpu: cpus()[0]?.model.trim() ?? unknown,
      logicalCores: availableParallelism(),
      memoryMb: Math.round(totalmem() / SideInspector.bytesPerMegabyte),
      governor: await SideInspector.readLine(
        '/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor',
      ),
      virtualisation: await SideInspector.detectVirtualisation(),
      cpuLimit: await SideInspector.readLine('/sys/fs/cgroup/cpu.max'),
      memoryLimit: await SideInspector.readLine('/sys/fs/cgroup/memory.max'),
      openFilesLimit: (await Bun.$`sh -c "ulimit -n"`.nothrow().quiet()).text().trim(),
    };
  }

  private static async readSystemName(): Promise<string> {
    if (process.platform !== 'linux') return process.platform;

    const description = await SideInspector.readText('/etc/os-release');

    return /^PRETTY_NAME="?(?<name>[^"\n]+)/m.exec(description)?.groups?.['name'] ?? 'linux';
  }

  /** A guest sees a flag of its CPU; which hypervisor it is, the hardware tables may tell. */
  private static async detectVirtualisation(): Promise<string> {
    if (process.platform !== 'linux') return SideInspector.unknown;

    const [cpuInfo, vendor, product, isContainer] = await Promise.all([
      SideInspector.readText('/proc/cpuinfo'),
      SideInspector.readLine('/sys/class/dmi/id/sys_vendor'),
      SideInspector.readLine('/sys/class/dmi/id/product_name'),
      Bun.file('/.dockerenv').exists(),
    ]);

    const hardware = [vendor, product].filter((name) => name !== SideInspector.unknown);

    return [
      SideInspector.describeCpuFlags(cpuInfo),
      ...hardware,
      ...(isContainer ? ['in a container'] : []),
    ].join(', ');
  }

  /** Only x86 has the flag, so elsewhere nothing is known. */
  private static describeCpuFlags(cpuInfo: string): string {
    const flags = /^flags\s*:.*$/m.exec(cpuInfo)?.[0];

    if (flags === undefined) return SideInspector.unknown;

    return /\bhypervisor\b/.test(flags) ? 'virtual machine' : 'no hypervisor seen';
  }

  private static async readLine(path: string): Promise<string> {
    const [line = ''] = (await SideInspector.readText(path)).split('\n');

    return line === '' ? SideInspector.unknown : line;
  }

  private static async readText(path: string): Promise<string> {
    return readFile(path, 'utf8').catch(() => '');
  }

  private static async inspectSoftware(): Promise<SoftwareReport> {
    const [commit, changes, node, packages] = await Promise.all([
      SideInspector.askGit('rev-parse', 'HEAD'),
      LocalChanges.hash(ServerBuild.projectFolder),
      NodeBinary.find(),
      SideInspector.readPackages(),
    ]);

    return {
      commit: commit === '' ? SideInspector.unknown : commit,
      hasLocalChanges: changes !== '',
      changes,
      bun: `${Bun.version} (${Bun.revision.slice(0, 9)})`,
      node: node?.version ?? null,
      packages,
    };
  }

  private static async askGit(...args: string[]): Promise<string> {
    const run = await Bun.$`git ${args}`.cwd(ServerBuild.projectFolder).nothrow().quiet();

    return run.exitCode === 0 ? run.text().trim() : '';
  }

  /** The versions that are installed, not the ranges that ask for them. */
  private static async readPackages(): Promise<Record<string, string>> {
    const { devDependencies }: { devDependencies: Record<string, string> } = await Bun.file(
      join(ServerBuild.projectFolder, 'package.json'),
    ).json();

    const names = Object.entries(devDependencies)
      .filter(([, range]) => !range.startsWith(SideInspector.workspacePrefix))
      .map(([name]) => name);

    const packages = join(ServerBuild.projectFolder, 'node_modules');

    const versions = await Promise.all([
      ...names.map(
        async (name) => [name, await SideInspector.readVersion(packages, name)] as const,
      ),
      ...SideInspector.servers.map(async ([name, adapter]) => {
        const beside = join(await realpath(join(packages, adapter)), '../..');

        return [name, await SideInspector.readVersion(beside, name)] as const;
      }),
    ]);

    return Object.fromEntries(versions);
  }

  private static async readVersion(folder: string, name: string): Promise<string> {
    const manifest: { version: string } = await Bun.file(join(folder, name, 'package.json')).json();

    return manifest.version;
  }
}
