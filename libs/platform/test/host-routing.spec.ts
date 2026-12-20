import type { INestApplication } from '@nestjs/common';
import { Controller, Get, HostParam, HttpStatus } from '@nestjs/common';

import request from 'supertest';

import { TestingApp } from '../src/testing/testing-app.ts';

@Controller({ host: ':tenant.example.com' })
class TenantController {
  @Get('whoami')
  public whoami(@HostParam('tenant') tenant: string): string {
    return tenant;
  }
}

describe('Host-based routing on BunAdapter', () => {
  let app: INestApplication;

  beforeAll(async () => {
    app = await TestingApp.create(TenantController);
  });

  afterAll(async () => {
    await app.close();
  });

  it('routes by the Host header and exposes host parameters', async () => {
    // When
    const response = await request(app.getHttpServer())
      .get('/whoami')
      .set('host', 'acme.example.com:8080');

    // Then
    expect(response.text).toBe('acme');
  });

  it('answers 404 when no controller serves the host', async () => {
    // When
    const response = await request(app.getHttpServer()).get('/whoami').set('host', 'other.org');

    // Then
    expect(response.status).toBe(HttpStatus.NOT_FOUND);
  });
});
