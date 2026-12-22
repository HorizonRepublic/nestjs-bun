import { VersioningType } from '@nestjs/common';
import type { VersioningOptions } from '@nestjs/common';

import { MicroBench } from '@repo/micro-bench';

import { VersionFilter } from '../src/router/version-filter.ts';
import { TestingRequest } from '../src/testing/testing-request.ts';

// Each row builds a request, as Bun keeps the headers after their first read
const headers = {
  accept: 'text/html, application/json;q=0.9;v=2',
  'x-version': '2',
  'user-agent': 'bench',
};

const pass = (): void => undefined;

const addRow = (name: string, version: string | string[], options: VersioningOptions): void => {
  const filter = VersionFilter.wrap(pass, version, options);

  MicroBench.add(name, () => {
    const request = TestingRequest.create(undefined, headers);

    MicroBench.keep(filter(request, request.res, pass));
  });
};

MicroBench.add('new request', () => {
  MicroBench.keep(TestingRequest.create(undefined, headers));
});

addRow('+ version by header', '2', { type: VersioningType.HEADER, header: 'x-version' });
addRow('+ another version by header', '1', { type: VersioningType.HEADER, header: 'x-version' });
addRow('+ version by media type', '2', { type: VersioningType.MEDIA_TYPE, key: 'v=' });

addRow('+ version by an extractor that gives a list', ['1', '2'], {
  type: VersioningType.CUSTOM,
  extractor: () => ['3', '2'],
});

await MicroBench.emit();
