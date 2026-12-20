// oxlint-disable-next-line no-restricted-imports -- upstream specs call vi.*, which only bun:test exports
import { vi } from 'bun:test';

// The upstream suite is written for Vitest and calls the global vi
Object.assign(globalThis, { vi });
