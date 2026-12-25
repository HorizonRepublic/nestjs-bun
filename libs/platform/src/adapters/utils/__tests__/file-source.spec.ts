import { createReadStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Controller, Get, Module, StreamableFile } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { Loopback } from '../../../testing/loopback.ts';
import { BunAdapter } from '../../bun.adapter.ts';
import { FileSource } from '../file-source.ts';

// It says that it is empty; others than Linux have none
const systemFile = process.platform === 'linux' ? '/proc/version' : import.meta.path;

@Controller()
class SystemController {
  @Get('version')
  public read(): StreamableFile {
    return new StreamableFile(createReadStream(systemFile));
  }
}

@Module({ controllers: [SystemController] })
class SystemModule {}

describe('FileSource', () => {
  it('leaves a file that says it is empty to its stream', async () => {
    // Given
    const path = join(tmpdir(), `empty-${Bun.randomUUIDv7()}`);

    await Bun.write(path, '');

    const source = createReadStream(path);

    // When
    const sut = FileSource.isUntouched(source) ? await FileSource.open(source) : undefined;

    // Then
    expect(sut).toBeNull();
    source.destroy();
    await rm(path);
  });

  it('sends a file of the system whole', async () => {
    // Given
    const app = await NestFactory.create(SystemModule, new BunAdapter(), { logger: false });

    await app.listen(0, Loopback.host);

    // When
    const sut = await fetch(`${await app.getUrl()}/version`);

    // Then
    expect(await sut.text()).toBe(await Bun.file(systemFile).text());
    await app.close();
  });
});
