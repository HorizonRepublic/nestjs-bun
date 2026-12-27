import { dirname } from 'node:path';

const name = '@nestjs/websockets';

/**
 * The isolated linker gives Nest a copy of @nestjs/websockets of its own, whose filters do not know
 * the WsException of an example. A reader has one copy, and so have examples imported after this.
 */
export const useNestCopy = async (): Promise<void> => {
  const nest = dirname(
    Bun.resolveSync('@nestjs/core/package.json', import.meta.dir),
  );
  const copy: object = await import(Bun.resolveSync(name, nest));

  jest.mock(name, () => copy);
};
