import { JwtService } from '@nestjs/jwt';
import { createTestApp, TEST_PASSWORD, TestApp } from './support/test-app';

interface ErrorBody {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

function decodePayload(jwt: string): Record<string, unknown> {
  const payload = jwt.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
}

function decodeHeader(jwt: string): Record<string, unknown> {
  const header = jwt.split('.')[0] ?? '';
  return JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as Record<string, unknown>;
}

describe('Staff authentication', () => {
  let t: TestApp;
  let venueId: string;
  let cashierId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });

  afterAll(async () => {
    await t.close();
  });

  beforeEach(async () => {
    await t.reset();
    venueId = await t.createVenue();
    cashierId = await t.createStaff({ venueId, login: 'cashier.olena', role: 'cashier' });
  });

  describe('POST /v1/auth/login', () => {
    it('returns an RS256 access token with contract claims and an opaque refresh token', async () => {
      const response = await t.http()
        .post('/v1/auth/login')
        .send({ login: 'cashier.olena', password: TEST_PASSWORD })
        .expect(200);

      const body = response.body as Record<string, unknown>;
      expect(Object.keys(body).sort()).toEqual(['access_token', 'expires_in', 'refresh_token', 'token_type']);
      expect(body.token_type).toBe('Bearer');
      expect(body.expires_in).toBe(900);
      expect(typeof body.refresh_token).toBe('string');
      expect((body.refresh_token as string).length).toBeGreaterThanOrEqual(20);

      const accessToken = body.access_token as string;
      expect(decodeHeader(accessToken).alg).toBe('RS256');
      const claims = decodePayload(accessToken);
      expect(claims).toMatchObject({ sub: cashierId, venue_id: venueId, role: 'cashier' });
      expect((claims.exp as number) - (claims.iat as number)).toBe(900);
    });

    it('accepts the login case-insensitively', async () => {
      await t.http().post('/v1/auth/login').send({ login: 'Cashier.Olena', password: TEST_PASSWORD }).expect(200);
    });

    it('stores only the SHA-256 of the refresh token', async () => {
      const tokens = await t.login('cashier.olena');

      const stored = await t.pool.query<{ token_hash: Buffer }>('SELECT token_hash FROM refresh_tokens');
      expect(stored.rows).toHaveLength(1);
      expect(stored.rows[0]?.token_hash.length).toBe(32);
      expect(stored.rows[0]?.token_hash.toString('utf8')).not.toContain(tokens.refresh_token);
    });

    it('answers a wrong password and an unknown login identically with 401 INVALID_CREDENTIALS', async () => {
      const wrongPassword = await t.http()
        .post('/v1/auth/login')
        .send({ login: 'cashier.olena', password: 'wrong-password-123' })
        .expect(401);
      const unknownLogin = await t.http()
        .post('/v1/auth/login')
        .send({ login: 'nobody.here', password: 'wrong-password-123' })
        .expect(401);

      expect(wrongPassword.body).toEqual({ code: 'INVALID_CREDENTIALS', message: 'Invalid login or password.' });
      expect(unknownLogin.body).toEqual(wrongPassword.body);
    });

    it('rejects a deactivated account with 401 INVALID_CREDENTIALS', async () => {
      await t.pool.query('UPDATE users SET is_active = false WHERE id = $1', [cashierId]);

      const response = await t.http()
        .post('/v1/auth/login')
        .send({ login: 'cashier.olena', password: TEST_PASSWORD })
        .expect(401);

      expect((response.body as ErrorBody).code).toBe('INVALID_CREDENTIALS');
    });

    it.each([
      ['a too short password', { login: 'cashier.olena', password: 'short' }, 'password'],
      ['a login with forbidden characters', { login: 'касир олена', password: TEST_PASSWORD }, 'login'],
      ['a missing password', { login: 'cashier.olena' }, 'password'],
      ['an extra field', { login: 'cashier.olena', password: TEST_PASSWORD, role: 'admin' }, 'role'],
    ])('rejects %s with 400 VALIDATION_ERROR', async (_case, payload, field) => {
      const response = await t.http().post('/v1/auth/login').send(payload).expect(400);

      const body = response.body as ErrorBody;
      expect(body.code).toBe('VALIDATION_ERROR');
      const fields = (body.details?.fields ?? []) as { field: string; issue: string }[];
      expect(fields.map((f) => f.field)).toContain(field);
    });

    it('locks the account for 15 minutes after 5 consecutive failures, even for the right password', async () => {
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        await t.http()
          .post('/v1/auth/login')
          .send({ login: 'cashier.olena', password: 'wrong-password-123' })
          .expect(401);
      }

      const before = Date.now();
      const response = await t.http()
        .post('/v1/auth/login')
        .send({ login: 'cashier.olena', password: TEST_PASSWORD })
        .expect(423);

      const body = response.body as ErrorBody;
      expect(body.code).toBe('ACCOUNT_LOCKED');
      expect(body.message).toBe('Account is locked after repeated failed attempts.');
      const lockedUntil = Date.parse(body.details?.locked_until as string);
      expect(lockedUntil - before).toBeGreaterThan(14 * 60 * 1000);
      expect(lockedUntil - before).toBeLessThanOrEqual(15 * 60 * 1000 + 5000);
    });

    it('resets the failure counter after a successful login', async () => {
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        await t.http()
          .post('/v1/auth/login')
          .send({ login: 'cashier.olena', password: 'wrong-password-123' })
          .expect(401);
      }
      await t.login('cashier.olena');
      await t.http()
        .post('/v1/auth/login')
        .send({ login: 'cashier.olena', password: 'wrong-password-123' })
        .expect(401);

      await t.login('cashier.olena');
    });

    it('lets the account in again once the lock has expired', async () => {
      await t.pool.query(
        "UPDATE users SET locked_until = now() - interval '1 second' WHERE id = $1",
        [cashierId],
      );

      await t.login('cashier.olena');
    });

    it('answers an unknown login with 423 after 5 failures too, so the account existence is not revealed', async () => {
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        await t.http()
          .post('/v1/auth/login')
          .send({ login: 'ghost.user', password: 'wrong-password-123' })
          .expect(401);
      }

      const response = await t.http()
        .post('/v1/auth/login')
        .send({ login: 'ghost.user', password: 'wrong-password-123' })
        .expect(423);

      expect((response.body as ErrorBody).code).toBe('ACCOUNT_LOCKED');
      expect(typeof (response.body as ErrorBody).details?.locked_until).toBe('string');
    });

    it('does not let parallel guesses get past the 5-attempt limit', async () => {
      const responses = await Promise.all(
        Array.from({ length: 12 }, () =>
          t.http().post('/v1/auth/login').send({ login: 'cashier.olena', password: 'wrong-password-123' }),
        ),
      );

      const unauthorized = responses.filter((r) => r.status === 401).length;
      const locked = responses.filter((r) => r.status === 423).length;
      expect(unauthorized).toBeLessThanOrEqual(5);
      expect(unauthorized + locked).toBe(12);
    });

    it('counts failures on a deactivated account too, so it looks like any other account', async () => {
      await t.pool.query('UPDATE users SET is_active = false WHERE id = $1', [cashierId]);
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        await t.http()
          .post('/v1/auth/login')
          .send({ login: 'cashier.olena', password: 'wrong-password-123' })
          .expect(401);
      }

      await t.http()
        .post('/v1/auth/login')
        .send({ login: 'cashier.olena', password: 'wrong-password-123' })
        .expect(423);
    });

    it('limits anonymous auth routes to 30 requests a minute per IP with 429 RATE_LIMITED and Retry-After', async () => {
      for (let attempt = 1; attempt <= 30; attempt += 1) {
        await t.http().post('/v1/auth/refresh').send({ refresh_token: 'x'.repeat(40) }).expect(401);
      }

      const response = await t.http().post('/v1/auth/refresh').send({ refresh_token: 'x'.repeat(40) }).expect(429);

      expect((response.body as ErrorBody).code).toBe('RATE_LIMITED');
      const retryAfter = Number(response.headers['retry-after']);
      expect(retryAfter).toBeGreaterThanOrEqual(1);
      expect(retryAfter).toBeLessThanOrEqual(60);
      expect((response.body as ErrorBody).details?.retry_after_seconds).toBe(retryAfter);
    });

    it('keeps the auth limit apart from other anonymous routes of the same IP: buyers loading photos do not block sign-in', async () => {
      const unknownPhoto = '/v1/media/lots/00000000-0000-4000-8000-000000000000/00000000-0000-4000-8000-000000000001.jpg';
      for (let request = 1; request <= 31; request += 1) {
        await t.http().get(unknownPhoto).expect(404);
      }

      await t.http().post('/v1/auth/login').send({ login: 'cashier.olena', password: TEST_PASSWORD }).expect(200);
    });
  });

  describe('POST /v1/auth/refresh', () => {
    it('rotates the refresh token and issues a new pair', async () => {
      const first = await t.login('cashier.olena');

      const response = await t.http().post('/v1/auth/refresh').send({ refresh_token: first.refresh_token }).expect(200);

      const second = response.body as Record<string, unknown>;
      expect(Object.keys(second).sort()).toEqual(['access_token', 'expires_in', 'refresh_token', 'token_type']);
      expect(second.refresh_token).not.toBe(first.refresh_token);
      expect(decodePayload(second.access_token as string)).toMatchObject({ sub: cashierId, role: 'cashier' });
    });

    it('rejects an unknown refresh token with 401 INVALID_REFRESH_TOKEN', async () => {
      const response = await t.http().post('/v1/auth/refresh').send({ refresh_token: 'z'.repeat(43) }).expect(401);

      expect(response.body).toEqual({
        code: 'INVALID_REFRESH_TOKEN',
        message: 'Refresh token is invalid or has been used.',
      });
    });

    it('rejects an expired refresh token', async () => {
      const tokens = await t.login('cashier.olena');
      await t.pool.query("UPDATE refresh_tokens SET expires_at = now() - interval '1 second'");

      await t.http().post('/v1/auth/refresh').send({ refresh_token: tokens.refresh_token }).expect(401);
    });

    it('treats a replay within 30 s of rotation as a retry: issues a pair and invalidates the lost one', async () => {
      const first = await t.login('cashier.olena');
      const lost = (await t.http().post('/v1/auth/refresh').send({ refresh_token: first.refresh_token }).expect(200))
        .body as { refresh_token: string };

      const retried = (await t.http().post('/v1/auth/refresh').send({ refresh_token: first.refresh_token }).expect(200))
        .body as { refresh_token: string };

      await t.http().post('/v1/auth/refresh').send({ refresh_token: retried.refresh_token }).expect(200);
      await t.http().post('/v1/auth/refresh').send({ refresh_token: lost.refresh_token }).expect(401);
    });

    it('revokes the chain when the owner presents a successor revoked by someone else\'s replay', async () => {
      const first = await t.login('cashier.olena');
      const owner = (await t.http().post('/v1/auth/refresh').send({ refresh_token: first.refresh_token }).expect(200))
        .body as { refresh_token: string };
      const attacker = (await t.http().post('/v1/auth/refresh').send({ refresh_token: first.refresh_token }).expect(200))
        .body as { refresh_token: string };

      await t.http().post('/v1/auth/refresh').send({ refresh_token: owner.refresh_token }).expect(401);

      await t.http().post('/v1/auth/refresh').send({ refresh_token: attacker.refresh_token }).expect(401);
    });

    it('treats a replay within 30 s as reuse once the successor has already been used', async () => {
      const first = await t.login('cashier.olena');
      const second = (await t.http().post('/v1/auth/refresh').send({ refresh_token: first.refresh_token }).expect(200))
        .body as { refresh_token: string };
      const third = (await t.http().post('/v1/auth/refresh').send({ refresh_token: second.refresh_token }).expect(200))
        .body as { refresh_token: string };

      await t.http().post('/v1/auth/refresh').send({ refresh_token: first.refresh_token }).expect(401);

      await t.http().post('/v1/auth/refresh').send({ refresh_token: third.refresh_token }).expect(401);
    });

    it('revokes the whole chain when a token replaced more than 30 s ago is reused', async () => {
      const first = await t.login('cashier.olena');
      const second = (await t.http().post('/v1/auth/refresh').send({ refresh_token: first.refresh_token }).expect(200))
        .body as { refresh_token: string };
      await t.pool.query(
        "UPDATE refresh_tokens SET rotated_at = now() - interval '31 seconds' WHERE rotated_at IS NOT NULL",
      );

      const reuse = await t.http().post('/v1/auth/refresh').send({ refresh_token: first.refresh_token }).expect(401);
      expect((reuse.body as ErrorBody).code).toBe('INVALID_REFRESH_TOKEN');

      await t.http().post('/v1/auth/refresh').send({ refresh_token: second.refresh_token }).expect(401);
    });

    it('does not touch other sessions of the same user when one chain is revoked', async () => {
      const phone = await t.login('cashier.olena');
      const tablet = await t.login('cashier.olena');
      await t.http().post('/v1/auth/refresh').send({ refresh_token: phone.refresh_token }).expect(200);
      await t.pool.query(
        "UPDATE refresh_tokens SET rotated_at = now() - interval '31 seconds' WHERE rotated_at IS NOT NULL",
      );
      await t.http().post('/v1/auth/refresh').send({ refresh_token: phone.refresh_token }).expect(401);

      await t.http().post('/v1/auth/refresh').send({ refresh_token: tablet.refresh_token }).expect(200);
    });

    it('rejects refresh for a deactivated account', async () => {
      const tokens = await t.login('cashier.olena');
      await t.pool.query('UPDATE users SET is_active = false WHERE id = $1', [cashierId]);

      await t.http().post('/v1/auth/refresh').send({ refresh_token: tokens.refresh_token }).expect(401);
    });

    it('rejects a malformed body with 400 VALIDATION_ERROR', async () => {
      const response = await t.http().post('/v1/auth/refresh').send({ refresh_token: 'short' }).expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });
  });

  describe('POST /v1/auth/logout', () => {
    it('answers 204 with an empty body and needs no access token', async () => {
      const tokens = await t.login('cashier.olena');

      const response = await t.http().post('/v1/auth/logout').send({ refresh_token: tokens.refresh_token }).expect(204);

      expect(response.text).toBe('');
    });

    it('makes the refresh token unusable afterwards', async () => {
      const tokens = await t.login('cashier.olena');
      await t.http().post('/v1/auth/logout').send({ refresh_token: tokens.refresh_token }).expect(204);

      const response = await t.http().post('/v1/auth/refresh').send({ refresh_token: tokens.refresh_token }).expect(401);
      expect((response.body as ErrorBody).code).toBe('INVALID_REFRESH_TOKEN');
    });

    it('revokes the whole chain of this login, including tokens replaced earlier', async () => {
      const first = await t.login('cashier.olena');
      const second = (await t.http().post('/v1/auth/refresh').send({ refresh_token: first.refresh_token }).expect(200))
        .body as { refresh_token: string };

      await t.http().post('/v1/auth/logout').send({ refresh_token: second.refresh_token }).expect(204);

      // Even within the 30 s retry grace, a replaced token of a logged-out chain gets nothing.
      await t.http().post('/v1/auth/refresh').send({ refresh_token: first.refresh_token }).expect(401);
      await t.http().post('/v1/auth/refresh').send({ refresh_token: second.refresh_token }).expect(401);
      const live = await t.pool.query('SELECT 1 FROM refresh_tokens WHERE revoked_at IS NULL');
      expect(live.rowCount).toBe(0);
    });

    it('logs out a chain when given a token that was already replaced', async () => {
      const first = await t.login('cashier.olena');
      const second = (await t.http().post('/v1/auth/refresh').send({ refresh_token: first.refresh_token }).expect(200))
        .body as { refresh_token: string };

      await t.http().post('/v1/auth/logout').send({ refresh_token: first.refresh_token }).expect(204);

      await t.http().post('/v1/auth/refresh').send({ refresh_token: second.refresh_token }).expect(401);
    });

    it('does not touch other logins of the same user', async () => {
      const phone = await t.login('cashier.olena');
      const tablet = await t.login('cashier.olena');

      await t.http().post('/v1/auth/logout').send({ refresh_token: phone.refresh_token }).expect(204);

      await t.http().post('/v1/auth/refresh').send({ refresh_token: tablet.refresh_token }).expect(200);
    });

    it('answers a repeated logout with 204 too', async () => {
      const tokens = await t.login('cashier.olena');
      await t.http().post('/v1/auth/logout').send({ refresh_token: tokens.refresh_token }).expect(204);

      await t.http().post('/v1/auth/logout').send({ refresh_token: tokens.refresh_token }).expect(204);
    });

    it('answers an unknown and an expired refresh token with 204, so the session state is not revealed', async () => {
      await t.http().post('/v1/auth/logout').send({ refresh_token: 'z'.repeat(43) }).expect(204);

      const tokens = await t.login('cashier.olena');
      await t.pool.query("UPDATE refresh_tokens SET expires_at = now() - interval '1 second'");
      await t.http().post('/v1/auth/logout').send({ refresh_token: tokens.refresh_token }).expect(204);
    });

    it('rejects a malformed body with 400 VALIDATION_ERROR', async () => {
      const response = await t.http().post('/v1/auth/logout').send({ refresh_token: 'short' }).expect(400);

      expect((response.body as ErrorBody).code).toBe('VALIDATION_ERROR');
    });
  });

  describe('Bearer access token', () => {
    it('accepts a valid token on a protected route', async () => {
      const tokens = await t.login('cashier.olena');

      await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${tokens.access_token}`).expect(200);
    });

    it('rejects a missing token with 401 UNAUTHORIZED', async () => {
      const response = await t.http().get('/v1/venue/me').expect(401);

      expect(response.body).toEqual({ code: 'UNAUTHORIZED', message: 'Missing or invalid credentials.' });
    });

    it('rejects an expired token', async () => {
      const expired = new JwtService().sign(
        { sub: cashierId, venue_id: venueId, role: 'cashier' },
        { algorithm: 'RS256', privateKey: t.privateKey, expiresIn: -10 },
      );

      await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${expired}`).expect(401);
    });

    it('rejects a token with alg none', async () => {
      const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const now = Math.floor(Date.now() / 1000);
      const payload = Buffer.from(
        JSON.stringify({ sub: cashierId, venue_id: venueId, role: 'admin', iat: now, exp: now + 600 }),
      ).toString('base64url');

      await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${header}.${payload}.`).expect(401);
    });

    it('rejects an HS256 token signed with the public key as the secret', async () => {
      const publicKey = process.env.JWT_PUBLIC_KEY ?? '';
      const forged = new JwtService().sign(
        { sub: cashierId, venue_id: venueId, role: 'admin' },
        { algorithm: 'HS256', secret: publicKey, expiresIn: 600 },
      );

      await t.http().get('/v1/venue/me').set('Authorization', `Bearer ${forged}`).expect(401);
    });
  });

  describe('X-Correlation-Id', () => {
    it('echoes a well-formed correlation id', async () => {
      const response = await t.http().get('/v1/venue/me').set('X-Correlation-Id', 'abc-123').expect(401);

      expect(response.headers['x-correlation-id']).toBe('abc-123');
    });

    it('replaces a malformed correlation id with a generated one', async () => {
      const response = await t.http().get('/v1/venue/me').set('X-Correlation-Id', 'bad id\twith tab').expect(401);

      expect(response.headers['x-correlation-id']).toMatch(/^[A-Za-z0-9-]{1,64}$/);
      expect(response.headers['x-correlation-id']).not.toBe('bad id\twith tab');
    });
  });
});
