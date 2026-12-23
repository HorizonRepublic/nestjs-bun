import { PatchAnchorMissingError } from '../errors/patch-anchor-missing.error.ts';
import { SuiteTransform } from '../transform.ts';

// Any tag works: the transform only names it in the header
const tag = 'v1.2.3';

const upstreamAdaptersModule = `import { NodeAdapter } from '@nestjs/platform-node';

export type AdapterName = 'express' | 'node';

const factories = {
  express: () => new ExpressAdapter(),
  node: () => new NodeAdapter(),
};

export function adapters(...names: AdapterName[]): [AdapterName][] {
  return names.map(name => [name]);
}
`;

describe('SuiteTransform.patchAdaptersModule', () => {
  it('builds the target adapter for the "node" cases and skips the other adapters', () => {
    // When
    const patched = SuiteTransform.patchAdaptersModule(upstreamAdaptersModule);

    // Then
    expect(patched).toContain("import { BunAdapter } from '@nestjs-bun/platform';");

    expect(patched).toContain(
      "export const TargetAdapter = process.env['NEST_CONFORMANCE_ADAPTER'] === 'node' ? NodeAdapter : BunAdapter;",
    );

    expect(patched).toContain('node: () => new TargetAdapter(),');
    expect(patched).toContain("return names.filter(name => name === 'node').map(name => [name]);");
  });

  it('fails when upstream no longer has the code it patches', () => {
    // Given
    const changedUpstream = upstreamAdaptersModule.replace('names.map', 'names.flatMap');

    // When / Then
    expect(() => SuiteTransform.patchAdaptersModule(changedUpstream)).toThrow(
      PatchAnchorMissingError,
    );
  });
});

describe('SuiteTransform.useTargetAdapter', () => {
  it('builds the target adapter where a spec builds a NodeAdapter', () => {
    // Given
    const spec = [
      "import { NodeAdapter } from '@nestjs/platform-node';",
      'const adapter = new NodeAdapter({ trustProxy: true });',
    ].join('\n');

    // When
    const patched = SuiteTransform.useTargetAdapter(
      spec,
      'integration/http-adapters/e2e/request-options.spec.ts',
    );

    // Then
    expect(patched).toContain("import { TargetAdapter } from '../src/adapters.js';");
    expect(patched).toContain('const adapter = new TargetAdapter({ trustProxy: true });');
  });

  it('imports the target adapter relative to a module next to the adapters module', () => {
    // Given
    const helper = "import { NodeAdapter } from '@nestjs/platform-node';\nnew NodeAdapter();";

    // When
    const patched = SuiteTransform.useTargetAdapter(
      helper,
      'integration/http-adapters/src/adapters-helper.ts',
    );

    // Then
    expect(patched).toContain("import { TargetAdapter } from './adapters.js';");
  });

  it('leaves a file that builds no NodeAdapter unchanged', () => {
    // Given
    const spec = "import { adapters } from '../src/adapters.js';";

    // When / Then
    expect(
      SuiteTransform.useTargetAdapter(spec, 'integration/http-adapters/e2e/responses.spec.ts'),
    ).toBe(spec);
  });
});

describe('SuiteTransform.useTargetAdapter with an unusual construction', () => {
  it('fails instead of leaving a NodeAdapter it cannot rewrite', () => {
    // Given
    const spec =
      "import { NodeAdapter } from '@nestjs/platform-node';\nnew NodeAdapter<Options>({});";

    // When / Then
    expect(() =>
      SuiteTransform.useTargetAdapter(spec, 'integration/http-adapters/e2e/a.spec.ts'),
    ).toThrow(PatchAnchorMissingError);
  });
});

describe('SuiteTransform.transformFile', () => {
  it('heads TypeScript files with their upstream source and license', () => {
    // When
    const copied = SuiteTransform.transformFile(
      { path: 'integration/http-adapters/e2e/responses.spec.ts', content: 'export {};\n' },
      tag,
    );

    // Then
    expect(copied).toBe(
      '// Copied from nestjs/nest v1.2.3, integration/http-adapters/e2e/responses.spec.ts. MIT License, see LICENSE.\nexport {};\n',
    );
  });

  it('copies other files as they are', () => {
    // Given
    const template = {
      path: 'integration/http-adapters/src/views/templates/index.tpl',
      content: '<p>{{name}}</p>',
    };

    // When / Then
    expect(SuiteTransform.transformFile(template, tag)).toBe('<p>{{name}}</p>');
  });

  it('gives the burst of events its size, which code scanning wants from no request', () => {
    // When
    const copied = SuiteTransform.transformFile(
      {
        path: 'integration/nest-application/sse/src/app.controller.ts',
        content: "const payload = 'X'.repeat(parseInt(size, 10));",
      },
      tag,
    );

    // Then
    expect(copied).toContain("const payload = 'X'.repeat(65536);");
  });

  it('patches the adapters module', () => {
    // When
    const copied = SuiteTransform.transformFile(
      { path: 'integration/http-adapters/src/adapters.ts', content: upstreamAdaptersModule },
      tag,
    );

    // Then
    expect(copied).toContain('node: () => new TargetAdapter(),');
  });
});

describe('SuiteTransform.patchTsconfig', () => {
  const upstreamTsconfig = JSON.stringify({
    compilerOptions: {
      types: ['vitest/globals'],
      experimentalDecorators: true,
      paths: { '@nestjs/core': ['../../packages/core'] },
      outDir: './dist',
    },
    include: ['src/**/*'],
  });

  it('swaps Vitest globals for Bun test globals and drops the monorepo paths and outDir', () => {
    // When
    const patched = JSON.parse(SuiteTransform.patchTsconfig(upstreamTsconfig));

    // Then
    expect(patched).toEqual({
      compilerOptions: {
        types: ['bun-types', 'bun-types/test-globals'],
        experimentalDecorators: true,
      },
      include: ['src/**/*'],
    });
  });

  it('is applied when the suite tsconfig is copied', () => {
    // When
    const copied = SuiteTransform.transformFile(
      { path: 'integration/http-adapters/tsconfig.json', content: upstreamTsconfig },
      'v1.2.3',
    );

    // Then
    expect(copied).toBe(SuiteTransform.patchTsconfig(upstreamTsconfig));
  });

  it('fails loudly when the upstream tsconfig has no compiler options', () => {
    expect(() => SuiteTransform.patchTsconfig('{}')).toThrow(PatchAnchorMissingError);
  });
});

describe('SuiteTransform.markTypes', () => {
  it('imports the interfaces of Nest as types, and leaves what exists at runtime', () => {
    // Given
    const source = [
      "import { Body, RawBodyRequest as Raw, type NestModule } from '@nestjs/common';",
      "import express, { Request, Router } from 'express';",
      "import { NodeRequest } from '@nestjs/platform-node';",
    ].join('\n');

    // When
    const marked = SuiteTransform.markTypes(source);

    // Then
    expect(marked).toBe(
      [
        "import { Body, type RawBodyRequest as Raw, type NestModule } from '@nestjs/common';",
        "import express, { type Request, Router } from 'express';",
        "import { NodeRequest } from '@nestjs/platform-node';",
      ].join('\n'),
    );
  });
});

describe('SuiteTransform.dropFastifyUploads', () => {
  it('compares the other two adapters', () => {
    // Given
    const source = [
      "const adapterNames = ['express', 'fastify', 'node'] as const;",
      '    expect(results.fastify).toEqual(results.express);',
      '    expect(results.node).toEqual(results.express);',
      '      expect(readdirSync(dirs.fastify)).toEqual([]);',
      '',
    ].join('\n');

    // When / Then
    expect(SuiteTransform.dropFastifyUploads(source)).toBe(
      [
        "const adapterNames = ['express', 'node'] as const;",
        '    expect(results.node).toEqual(results.express);',
        '',
      ].join('\n'),
    );
  });

  it('fails when upstream names the adapters in another way', () => {
    expect(() => SuiteTransform.dropFastifyUploads('const names = [];')).toThrow(
      PatchAnchorMissingError,
    );
  });
});

describe('SuiteTransform.transformFile on the custom versioning spec', () => {
  it('reads the same versions with an expression that does not backtrack', () => {
    // Given
    const file = {
      path: 'integration/versioning/e2e/custom-versioning.spec.ts',
      content: String.raw`header.match(/v(\d+\.?\d*)\+json$/)`,
    };

    // When / Then
    expect(SuiteTransform.transformFile(file, tag)).toContain(
      String.raw`header.match(/v(\d+(?:\.\d*)?)\+json$/)`,
    );
  });
});
