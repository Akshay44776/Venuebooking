import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { ACCESS_COOKIE, CSRF_COOKIE, REFRESH_COOKIE } from '@sjbit/shared';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configureApp } from '../../src/app.factory';
import { AppModule } from '../../src/app.module';
import { ENV, loadEnv } from '../../src/common/env';
import { RedisService } from '../../src/common/infra.module';
import { OutboxRelay } from '../../src/common/outbox.relay';
import { AUTH_CONFIG, buildAuthConfig } from '../../src/modules/auth/auth.config';
import { base32Decode, hotp, totpStep } from '../../src/modules/auth/totp';
import { ownerPool } from './helpers';

interface MockClaims {
  sub: string;
  email: string;
  email_verified: boolean;
  hd?: string;
  name?: string;
}

/** Minimal local OIDC provider serving discovery, JWKS, authorize, and PKCE token exchange. */
async function startMockOidcProvider(clientId: string) {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const publicJwk = { ...(await exportJWK(publicKey)), kid: 'mock-key-1', use: 'sig', alg: 'RS256' };

  let nextClaims: MockClaims = {
    sub: 'oidc-student-1',
    email: 'student.one@sjbit.edu.in',
    email_verified: true,
    hd: 'sjbit.edu.in',
    name: 'Student One',
  };

  const pendingCodes = new Map<string, { nonce: string; codeChallenge: string; claims: MockClaims }>();

  let baseUrl = '';
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', baseUrl || 'http://127.0.0.1');

    if (req.method === 'GET' && url.pathname === '/.well-known/openid-configuration') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          issuer: baseUrl,
          authorization_endpoint: `${baseUrl}/authorize`,
          token_endpoint: `${baseUrl}/token`,
          jwks_uri: `${baseUrl}/jwks`,
        }),
      );
      return;
    }

    if (req.method === 'GET' && url.pathname === '/jwks') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ keys: [publicJwk] }));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/token') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      const code = params.get('code') ?? '';
      const verifier = params.get('code_verifier') ?? '';
      const record = pendingCodes.get(code);
      if (!record) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_grant' }));
        return;
      }
      pendingCodes.delete(code);

      const expectedChallenge = createHash('sha256').update(verifier).digest('base64url');
      if (expectedChallenge !== record.codeChallenge) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_grant' }));
        return;
      }

      const idToken = await new SignJWT({
        email: record.claims.email,
        email_verified: record.claims.email_verified,
        ...(record.claims.hd ? { hd: record.claims.hd } : {}),
        ...(record.claims.name ? { name: record.claims.name } : {}),
        nonce: record.nonce,
        azp: clientId,
      })
        .setProtectedHeader({ alg: 'RS256', kid: 'mock-key-1' })
        .setIssuer(baseUrl)
        .setAudience(clientId)
        .setSubject(record.claims.sub)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(privateKey);

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id_token: idToken, token_type: 'Bearer', expires_in: 300 }));
      return;
    }

    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Mock OIDC failed to bind port');
  baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    issuer: baseUrl,
    setClaims(claims: MockClaims) {
      nextClaims = claims;
    },
    issueCodeForAuthorizeUrl(authorizeUrl: string): { code: string; state: string } {
      const parsed = new URL(authorizeUrl);
      const state = parsed.searchParams.get('state') ?? '';
      const nonce = parsed.searchParams.get('nonce') ?? '';
      const codeChallenge = parsed.searchParams.get('code_challenge') ?? '';
      const code = `code-${randomUUID()}`;
      pendingCodes.set(code, { nonce, codeChallenge, claims: { ...nextClaims } });
      return { code, state };
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    },
  };
}

function parseSetCookies(headers: string | string[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const list = Array.isArray(headers) ? headers : headers ? [headers] : [];
  for (const raw of list) {
    const first = raw.split(';', 1)[0];
    if (!first) continue;
    const eq = first.indexOf('=');
    if (eq > 0) out[first.slice(0, eq)] = decodeURIComponent(first.slice(eq + 1));
  }
  return out;
}

describe('Phase 1 OIDC Auth, Sessions, Consent & 2FA (Postgres + Redis + Mock OIDC)', () => {
  let redisContainer: StartedRedisContainer;
  let owner: pg.Pool;
  let app: NestExpressApplication;
  let redisService: RedisService;
  let oidcProvider: Awaited<ReturnType<typeof startMockOidcProvider>>;

  const runOidcSignIn = async (claims: MockClaims, returnTo = '/venues') => {
    oidcProvider.setClaims(claims);
    const agent = request.agent(app.getHttpServer());
    const startRes = await agent.get(`/api/v1/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`);
    expect(startRes.status).toBe(302);
    const authUrl = startRes.headers.location as string;
    const { code, state } = oidcProvider.issueCodeForAuthorizeUrl(authUrl);
    const cbRes = await agent.get(`/api/v1/auth/google/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`);
    return { agent, cbRes };
  };

  beforeAll(async () => {
    owner = ownerPool();
    redisContainer = await new RedisContainer('redis:7-alpine').start();
    oidcProvider = await startMockOidcProvider('mock-google-client');

    const testEnv = loadEnv({
      NODE_ENV: 'test',
      PORT: '4000',
      APP_URL: 'http://localhost:3000',
      API_URL: 'http://localhost:4000',
      DATABASE_URL: process.env.TEST_DATABASE_URL_APP,
      REDIS_URL: redisContainer.getConnectionUrl(),
      ALLOWED_EMAIL_DOMAIN: 'sjbit.edu.in',
      JWT_ACCESS_SECRET: 'a'.repeat(32),
      JWT_REFRESH_SECRET: 'b'.repeat(32),
      QR_SIGNING_SECRET: 'c'.repeat(32),
      DATA_ENCRYPTION_KEY: 'd'.repeat(32),
      GOOGLE_CLIENT_ID: 'mock-google-client',
      GOOGLE_CLIENT_SECRET: 'mock-secret',
      AUTH_DEV_STUB: 'false',
    });

    const authCfg = buildAuthConfig(testEnv, {
      OIDC_ISSUER: oidcProvider.issuer,
      OIDC_REDIRECT_URI: 'http://localhost:4000/api/v1/auth/google/callback',
    });

    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ENV)
      .useValue(testEnv)
      .overrideProvider(AUTH_CONFIG)
      .useValue(authCfg)
      .overrideProvider(OutboxRelay)
      .useValue({ onModuleInit() {}, onModuleDestroy() {} })
      .compile();

    app = mod.createNestApplication<NestExpressApplication>();
    redisService = mod.get(RedisService);
    configureApp(app, testEnv);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await oidcProvider?.close();
    await redisContainer?.stop();
    await owner?.end();
  });

  it('rejects wrong domains, unverified emails, and missing/spoofed hd claims without issuing cookies', async () => {
    const cases: Array<{ claims: MockClaims; expectedError: string }> = [
      {
        claims: { sub: 'bad-1', email: 'outsider@gmail.com', email_verified: true, hd: 'gmail.com' },
        expectedError: 'wrong_domain',
      },
      {
        claims: { sub: 'bad-2', email: 'unverified@sjbit.edu.in', email_verified: false, hd: 'sjbit.edu.in' },
        expectedError: 'email_unverified',
      },
      {
        claims: { sub: 'bad-3', email: 'nohd@sjbit.edu.in', email_verified: true },
        expectedError: 'wrong_domain',
      },
      {
        claims: { sub: 'bad-4', email: 'spoof@sjbit.edu.in', email_verified: true, hd: 'evil.com' },
        expectedError: 'wrong_domain',
      },
    ];

    for (const c of cases) {
      const { cbRes } = await runOidcSignIn(c.claims);
      expect(cbRes.status).toBe(302);
      const loc = new URL(cbRes.headers.location as string);
      expect(loc.pathname).toBe('/login');
      expect(loc.searchParams.get('error')).toBe(c.expectedError);
      const cookies = parseSetCookies(cbRes.headers['set-cookie']);
      expect(cookies[ACCESS_COOKIE]).toBeUndefined();
      expect(cookies[REFRESH_COOKIE]).toBeUndefined();
    }
  });

  it('rejects expired external invites and admits valid invited external approvers with consent audit', async () => {
    const inviterId = randomUUID();
    await owner.query(`INSERT INTO users (id, email, name, role) VALUES ($1, $2, 'Admin Inviter', 'ADMIN')`, [
      inviterId,
      `inviter-${inviterId}@sjbit.edu.in`,
    ]);

    const expiredEmail = `expired-${randomUUID()}@bgs.edu.in`;
    await owner.query(
      `INSERT INTO external_approvers (id, email, invited_by, expires_at) VALUES ($1, $2, $3, now() - interval '1 day')`,
      [randomUUID(), expiredEmail, inviterId],
    );

    const expiredFlow = await runOidcSignIn({ sub: 'ext-exp', email: expiredEmail, email_verified: true });
    expect(new URL(expiredFlow.cbRes.headers.location as string).searchParams.get('error')).toBe('invite_expired');

    // Clear test-client IP failure counters triggered by earlier negative test cases
    await redisService.client.flushdb();

    const validEmail = `dean-${randomUUID()}@bgs.edu.in`;
    await owner.query(
      `INSERT INTO external_approvers (id, email, invited_by, expires_at) VALUES ($1, $2, $3, now() + interval '7 days')`,
      [randomUUID(), validEmail, inviterId],
    );

    const validFlow = await runOidcSignIn({ sub: `ext-ok-${randomUUID()}`, email: validEmail, email_verified: true });
    expect(new URL(validFlow.cbRes.headers.location as string).pathname).toBe('/venues');
    const cookies = parseSetCookies(validFlow.cbRes.headers['set-cookie']);
    expect(cookies[ACCESS_COOKIE]).toBeTruthy();
    expect(cookies[CSRF_COOKIE]).toBeTruthy();

    const meRes = await validFlow.agent.get('/api/v1/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.email).toBe(validEmail);

    const { rows: consents } = await owner.query<{ notice_version: string }>(
      `SELECT a.after->>'noticeVersion' AS notice_version
         FROM audit_log a JOIN users u ON u.id = a.actor_id
        WHERE u.email = $1 AND a.action = 'privacy.consent_recorded'`,
      [validEmail],
    );
    expect(consents.length).toBeGreaterThanOrEqual(1);
    expect(consents[0]?.notice_version).toBe('2026-12-draft');
  });

  it('sanitizes malicious returnTo open redirects, rotates refresh tokens, and revokes whole family on token reuse', async () => {
    const email = `rotate-${randomUUID()}@sjbit.edu.in`;
    const { cbRes } = await runOidcSignIn(
      { sub: `stu-${randomUUID()}`, email, email_verified: true, hd: 'sjbit.edu.in', name: 'Rotate User' },
      '//evil.example/steal',
    );
    expect(new URL(cbRes.headers.location as string).pathname).toBe('/venues');

    const cookies1 = parseSetCookies(cbRes.headers['set-cookie']);
    const refresh1 = cookies1[REFRESH_COOKIE]!;
    const csrf1 = cookies1[CSRF_COOKIE]!;
    expect(refresh1).toBeTruthy();

    // Superagent agent respects Set-Cookie Path=/api/v1/auth automatically on POST /api/v1/auth/refresh
    const rot1 = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`${REFRESH_COOKIE}=${refresh1}`, `${CSRF_COOKIE}=${csrf1}`])
      .set('x-csrf-token', csrf1);
    expect(rot1.status).toBe(200);
    const cookies2 = parseSetCookies(rot1.headers['set-cookie']);
    const refresh2 = cookies2[REFRESH_COOKIE]!;
    expect(refresh2).toBeTruthy();
    expect(refresh2).not.toBe(refresh1);

    // Replaying refresh1 must fail with 401 AND revoke the entire family (so refresh2 also stops working!)
    const replayRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`${REFRESH_COOKIE}=${refresh1}`, `${CSRF_COOKIE}=${csrf1}`])
      .set('x-csrf-token', csrf1);
    expect(replayRes.status).toBe(401);

    const afterRevokeRes = await request(app.getHttpServer())
      .post('/api/v1/auth/refresh')
      .set('Cookie', [`${REFRESH_COOKIE}=${refresh2}`, `${CSRF_COOKIE}=${csrf1}`])
      .set('x-csrf-token', csrf1);
    expect(afterRevokeRes.status).toBe(401);

    const { rows: auditRows } = await owner.query<{ action: string }>(
      `SELECT a.action FROM audit_log a JOIN users u ON u.id = a.actor_id WHERE u.email = $1 AND a.action = 'auth.refresh_reuse_detected'`,
      [email],
    );
    expect(auditRows.length).toBeGreaterThanOrEqual(2);
  });

  it('enforces 2FA setup & TOTP verification on ADMIN users before allowing protected admin routes', async () => {
    const adminEmail = `admin2fa-${randomUUID()}@sjbit.edu.in`;
    await owner.query(`INSERT INTO users (id, email, name, role) VALUES ($1, $2, 'Admin 2FA', 'ADMIN')`, [
      randomUUID(),
      adminEmail,
    ]);

    const { agent, cbRes } = await runOidcSignIn({
      sub: `adm-${randomUUID()}`,
      email: adminEmail,
      email_verified: true,
      hd: 'sjbit.edu.in',
    });
    expect(new URL(cbRes.headers.location as string).pathname).toBe('/login/two-factor');

    const cookies = parseSetCookies(cbRes.headers['set-cookie']);
    const csrf = cookies[CSRF_COOKIE]!;

    // Calling protected admin endpoint before TOTP verification must return 403 TWO_FACTOR_REQUIRED
    const blockedRes = await agent.get('/api/v1/admin/users');
    expect(blockedRes.status).toBe(403);
    expect(blockedRes.body.error.code).toBe('FORBIDDEN');

    // Begin 2FA setup (exempt route)
    const setupRes = await agent.post('/api/v1/auth/2fa/setup').set('x-csrf-token', csrf);
    expect(setupRes.status).toBe(200);
    expect(setupRes.body.otpauthUrl).toContain('otpauth://totp/');
    expect(Array.isArray(setupRes.body.recoveryCodes)).toBe(true);
    expect(setupRes.body.recoveryCodes).toHaveLength(10);

    const secret = new URL(setupRes.body.otpauthUrl as string).searchParams.get('secret')!;
    const validTotp = hotp(base32Decode(secret), totpStep(Date.now()));

    const verifyRes = await agent.post('/api/v1/auth/2fa/verify').set('x-csrf-token', csrf).send({ code: validTotp });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.ok).toBe(true);

    // Replaying the exact same step code must be rejected!
    const replayTotp = await agent.post('/api/v1/auth/2fa/verify').set('x-csrf-token', csrf).send({ code: validTotp });
    expect(replayTotp.status).toBe(400);

    // Now the admin endpoint works with the upgraded session cookie!
    const okRes = await agent.get('/api/v1/admin/users');
    expect(okRes.status).toBe(200);
    expect(Array.isArray(okRes.body.items)).toBe(true);
  });
});
