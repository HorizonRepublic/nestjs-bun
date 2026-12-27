import type { BunHttpRequest } from '@nestjs-bun/platform';

const { MEMBER_TOKEN: token } = process.env;

if (!token) throw new TypeError('Set MEMBER_TOKEN.');

export const isMember = (request: BunHttpRequest): boolean =>
  request.get('Authorization') === `Bearer ${token}`;
