import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createClient } from '@libsql/client';
import { OAuth2Client } from 'google-auth-library';
import { createApp } from '../server.mjs';
import { createGoogleAuth, createMailer } from '../src/account-routes.mjs';
import { getValidStreamerToken } from '../src/kick-api.mjs';
import { listenTestServer } from './listen.mjs';

const password = 'a brand new passphrase 72!';
const newPassword = 'a different passphrase 58!';
const cookie = (res, name) => res.headers.getSetCookie().find((item) => item.startsWith(name + '='))?.split(';')[0];
const joinCookies = (...items) => items.filter(Boolean).join('; ');

test('Brevo delivers auth emails over HTTPS with a verified mailbox, and Resend remains supported', async (t) => {
  const requests = [];
  let status = 201;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, headers: options.headers, message: JSON.parse(options.body) });
    return new Response(null, { status });
  });
  const from = 'KickBlerp <sender@gmail.com>';
  const to = 'test@example.net';
  const brevo = createMailer({ brevoApiKey: 'mock-brevo-key', from });
  await brevo({ to, purpose: 'verify', code: '123456' });
  await brevo({ to, purpose: 'reset', code: '654321' });
  await brevo({ to, purpose: 'changed' });
  for (const request of requests) {
    assert.equal(request.url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(request.headers['api-key'], 'mock-brevo-key');
    assert.deepEqual(request.message.sender, { name: 'KickBlerp', email: 'sender@gmail.com' });
    assert.deepEqual(request.message.to, [{ email: to }]);
  }
  assert.match(requests[0].message.textContent, /123456/);
  assert.match(requests[1].message.htmlContent, /654321/);
  assert.match(requests[2].message.subject, /password was changed/);
  const resend = createMailer({ apiKey: 'mock-resend-key', from });
  await resend({ to, purpose: 'verify', code: '123456' });
  assert.equal(requests.at(-1).url, 'https://api.resend.com/emails');
  assert.equal(requests.at(-1).message.from, from);
  status = 401;
  await assert.rejects(brevo({ to, purpose: 'verify', code: '123456' }), /provider rejected/);
});

async function fixture(t, { seed, google, kickOAuth } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kickblerp-auth-'));
  const file = `file:${path.join(dataDir, 'kickblerp.db').replaceAll('\\', '/')}`;
  const messages = [];
  let now = Date.now();
  if (seed) {
    const client = createClient({ url: file });
    try { await seed(client); } finally { client.close(); }
  }
  const app = await createApp({
    dataDir, enablePoller: false, kickOAuth, accountConfig: {
      google, mailer: async (message) => messages.push(message), audit: () => {}, clock: () => now,
    },
  });
  await listenTestServer(app.server);
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  t.after(async () => {
    await app.close();
    try {
      fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EBUSY') throw error;
    }
  });

  function request(route, { body, session, method = body === undefined ? 'GET' : 'POST', headers } = {}) {
    return fetch(origin + route, {
      method, redirect: 'manual',
      headers: { ...(session ? { Cookie: session } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }
  const post = (route, body, session) => request(route, { body, session });
  const register = (email) => post('/api/auth/register', { email, password });
  const codeFor = (email, purpose) => messages.findLast((message) => message.to === email && message.purpose === purpose)?.code;
  const verify = (code, session) => post('/api/auth/email/verify', { code }, session);
  async function verified(email) {
    const registration = await register(email);
    assert.equal(registration.status, 202, await registration.text());
    const response = await verify(codeFor(email, 'verify'), cookie(registration, 'kb_verify'));
    assert.equal(response.status, 200, await response.text());
    return cookie(response, 'kb_user');
  }
  return { app, file, messages, request, post, register, verify, verified, codeFor, tick: (ms) => { now += ms; } };
}

test('Email verification gates protected APIs and enforces expiry, attempts, single use and resend limits', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.register('bad@address')).status, 400);
  assert.equal((await f.post('/api/auth/register', { email: 'test@gmail.com', password: 'short' })).status, 400);
  const registration = await f.register('test@gmail.com');
  assert.equal(registration.status, 202);
  const pending = cookie(registration, 'kb_verify');
  assert.ok(pending);
  assert.equal(cookie(registration, 'kb_user'), undefined);
  const original = f.codeFor('test@gmail.com', 'verify');
  assert.match(original, /^\d{6}$/);
  const rejected = await f.request('/api/me', { session: pending });
  assert.equal(rejected.status, 401);
  assert.equal(rejected.headers.get('access-control-allow-origin'), null);
  assert.equal((await f.post('/api/auth/login', { email: 'test@gmail.com', password })).status, 202);
  assert.equal(f.messages.length, 1);
  assert.equal((await f.register('TEST@gmail.com')).status, 409);
  const csrf = await f.request('/api/auth/email/verify', {
    body: { code: original }, session: pending, headers: { Origin: 'https://untrusted.example' },
  });
  assert.equal(csrf.status, 403);
  assert.equal((await f.verify(original, undefined)).status, 401);
  assert.equal((await f.post('/api/auth/email/resend', {}, pending)).status, 429);
  const wrong = original === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await f.verify(wrong, pending)).status, 400);
  assert.equal((await f.verify(original, pending)).status, 400);
  f.tick(61000);
  assert.equal((await f.post('/api/auth/email/resend', {}, pending)).status, 200);
  assert.equal((await f.verify(original, pending)).status, 400);
  const replacement = f.codeFor('test@gmail.com', 'verify');
  f.tick(301000);
  assert.equal((await f.verify(replacement, pending)).status, 400);
  assert.equal((await f.post('/api/auth/email/resend', {}, pending)).status, 200);
  const latest = f.codeFor('test@gmail.com', 'verify');
  const verified = await f.verify(latest, pending);
  assert.equal(verified.status, 200, await verified.text());
  const session = cookie(verified, 'kb_user');
  assert.match(verified.headers.getSetCookie().find((value) => value.startsWith('kb_user=')), /HttpOnly; SameSite=Lax/);
  assert.equal((await f.request('/api/me', { session })).status, 200);
  assert.equal((await f.verify(latest, pending)).status, 401);
  assert.match((await f.app.db.getUserByEmail('test@gmail.com')).password_hash, /^\$argon2id\$/);
});

test('Password recovery verifies separate, one-use codes, rotates credentials and revokes every server-side session', async (t) => {
  const f = await fixture(t);
  const email = 'recovery@example.net';
  const session = await f.verified(email);
  const login = await f.post('/api/auth/login', { email, password });
  const anotherSession = cookie(login, 'kb_user');
  const unknown = await f.post('/api/auth/password/request', { email: 'unknown@example.net' });
  const known = await f.post('/api/auth/password/request', { email });
  assert.equal(known.status, 202);
  assert.equal(unknown.status, known.status);
  assert.deepEqual(await unknown.json(), await known.json());
  const pending = cookie(known, 'kb_recover');
  for (let tries = 0; tries < 100 && !f.codeFor(email, 'reset'); tries++) await delay(10);
  const resetCode = f.codeFor(email, 'reset');
  assert.match(resetCode, /^\d{6}$/);
  const emailCode = f.codeFor(email, 'verify');
  assert.notEqual(emailCode, resetCode);
  assert.equal((await f.post('/api/auth/password/verify', { code: emailCode }, pending)).status, 400);
  assert.equal((await f.post('/api/auth/password/verify', { code: resetCode }, cookie(unknown, 'kb_recover'))).status, 400);
  assert.equal((await f.post('/api/auth/password/reset', { password: newPassword, confirmPassword: newPassword })).status, 401);
  const response = await f.post('/api/auth/password/verify', { code: resetCode }, pending);
  assert.equal(response.status, 200);
  const grant = cookie(response, 'kb_reset');
  assert.equal((await f.post('/api/auth/password/verify', { code: resetCode }, pending)).status, 400);
  const reset = await f.post('/api/auth/password/reset', { password: newPassword, confirmPassword: newPassword }, grant);
  assert.equal(reset.status, 200, await reset.text());
  assert.equal(f.messages.at(-1).purpose, 'changed');
  assert.equal((await f.post('/api/auth/password/reset', { password, confirmPassword: password }, grant)).status, 401);
  assert.equal((await f.request('/api/me', { session })).status, 401);
  assert.equal((await f.request('/api/me', { session: anotherSession })).status, 401);
  assert.equal((await f.post('/api/auth/login', { email, password })).status, 401);
  assert.equal((await f.post('/api/auth/login', { email, password: newPassword })).status, 200);
});

test('Legacy users keep their records, must verify email and get upgraded password hashes after valid login', async (t) => {
  const email = 'legacy@example.net';
  const id = 'usr-legacy';
  const rawSession = crypto.randomBytes(24).toString('hex');
  const salt = crypto.randomBytes(16).toString('hex');
  const stored = salt + ':' + crypto.scryptSync(password, salt, 64).toString('hex');
  const f = await fixture(t, { seed: async (client) => {
    await client.executeMultiple(`
      CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL, invite_code TEXT NOT NULL UNIQUE, active_streamer_id TEXT DEFAULT '', created_at INTEGER NOT NULL);
      CREATE TABLE user_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    `);
    await client.execute({ sql: 'INSERT INTO users VALUES (?, ?, ?, ?, ?, ?, ?)', args: [id, email, 'Legacy', stored, 'old', '', Date.now()] });
    await client.execute({ sql: 'INSERT INTO user_sessions VALUES (?, ?, ?, ?)', args: [rawSession, id, Date.now(), Date.now() + 60000] });
  } });
  assert.equal((await f.request('/api/me', { session: 'kb_user=' + rawSession })).status, 401);
  const signin = await f.post('/api/auth/login', { email, password });
  assert.equal(signin.status, 202);
  assert.equal((await f.app.db.getUserByEmail(email)).id, id);
  assert.match((await f.app.db.getUserByEmail(email)).password_hash, /^\$argon2id\$/);
  const verified = await f.verify(f.codeFor(email, 'verify'), cookie(signin, 'kb_verify'));
  assert.equal(verified.status, 200);
  const me = await f.request('/api/me', { session: cookie(verified, 'kb_user') });
  assert.equal(me.status, 200);
  assert.equal((await me.json()).streamer.username, 'Legacy Studio');
});

test('Mocked Google OAuth binds state and PKCE to the browser, keeps one email account, and permits explicit linking', async (t) => {
  const profiles = {
    new: { email: 'google-user@gmail.com', subject: 'google1', authoritative: true },
    existing: { email: 'existing@gmail.com', subject: 'google2', authoritative: true },
    existingOther: { email: 'existing@gmail.com', subject: 'google2-alt', authoritative: true },
    unverified: { email: 'unverified@gmail.com', subject: 'google-unver', authoritative: true },
    manual: { email: 'manual@gmail.com', subject: 'google-manual', authoritative: true },
    outside: { email: 'outside@example.net', subject: 'google3', authoritative: false },
    outsideExisting: { email: 'outside-existing@example.net', subject: 'google4', authoritative: false },
  };
  const google = {
    start({ state, challenge, nonce }) {
      assert.match(challenge, /^[\w-]{43}$/);
      assert.match(nonce, /^[\w-]{43}$/);
      return 'https://accounts.google.com/o/oauth2/v2/auth?state=' + state;
    },
    async finish({ code, verifier, nonce }) {
      assert.match(verifier, /^[\w-]{43}$/);
      assert.match(nonce, /^[\w-]{43}$/);
      if (!profiles[code]) throw new Error('Mock provider denied access.');
      return profiles[code];
    },
  };
  const f = await fixture(t, { google });
  assert.match(await (await f.request('/login')).text(), /Sign in with Google/);
  async function start(existing = '') {
    const response = await f.request('/api/auth/google/' + (existing ? 'link' : 'start'), { session: existing });
    const state = new URL(response.headers.get('location')).searchParams.get('state');
    const binding = cookie(response, 'kb_google');
    return { state, binding, existing };
  }
  function finish(flow, code, session = joinCookies(flow.existing, flow.binding)) {
    return f.request('/api/auth/google/callback?state=' + flow.state + '&code=' + code, { session });
  }
  const flow = await start();
  assert.match((await finish(flow, 'new', '')).headers.get('location'), /google_failed/);
  const created = await finish(flow, 'new');
  assert.equal(created.headers.get('location'), '/');
  assert.ok(cookie(created, 'kb_user'));
  assert.match((await finish(flow, 'new')).headers.get('location'), /google_failed/);
  assert.ok(cookie(await finish(await start(), 'new'), 'kb_user'));
  assert.equal(await f.app.db.countUsers(), 1);
  assert.match((await finish(await start(), 'outside')).headers.get('location'), /google_sign_in_first/);

  // Authoritative Gmail signs directly into verified existing account while preserving password sign-in
  const existingSession = await f.verified('existing@gmail.com');
  const existingGoogle = await finish(await start(), 'existing');
  assert.equal(existingGoogle.headers.get('location'), '/');
  assert.ok(cookie(existingGoogle, 'kb_user'));
  assert.equal((await f.post('/api/auth/login', { email: 'existing@gmail.com', password })).status, 200);
  // A different Google subject cannot take over an already-linked account
  assert.match((await finish(await start(), 'existingOther')).headers.get('location'), /google_sign_in_first/);

  // Explicit linkGoogle flow from an active session works on an unlinked verified account
  const manualSession = await f.verified('manual@gmail.com');
  assert.match((await finish(await start(manualSession), 'manual')).headers.get('location'), /google_linked/);
  assert.ok(cookie(await finish(await start(), 'manual'), 'kb_user'));

  // Authoritative Gmail verifies unverified account and clears pre-existing unverified password
  assert.equal((await f.register('unverified@gmail.com')).status, 202);
  const unverifiedGoogle = await finish(await start(), 'unverified');
  assert.equal(unverifiedGoogle.headers.get('location'), '/');
  assert.ok(cookie(unverifiedGoogle, 'kb_user'));
  assert.equal((await f.post('/api/auth/login', { email: 'unverified@gmail.com', password })).status, 401);

  // Non-authoritative domain still cannot auto-link to an existing account
  await f.verified('outside-existing@example.net');
  assert.match((await finish(await start(), 'outsideExisting')).headers.get('location'), /google_sign_in_first/);
  assert.equal(await f.app.db.countUsers(), 5);
});

test('Google ID token validation rejects invalid signature, issuer, audience, expiry, nonce and email claims', async (t) => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const untrusted = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  const seconds = Math.floor(Date.now() / 1000);
  const nonce = 'expected-nonce';
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'test-key' })).toString('base64url');
  function sign(claims = {}, key = privateKey) {
    const payload = Buffer.from(JSON.stringify({
      iss: 'https://accounts.google.com', aud: 'test-client', iat: seconds - 60, exp: seconds + 600,
      nonce, email_verified: true, email: 'verified@gmail.com', sub: 'google-subject', ...claims,
    })).toString('base64url');
    const data = header + '.' + payload;
    return data + '.' + crypto.sign('RSA-SHA256', Buffer.from(data), key).toString('base64url');
  }
  let token = sign();
  t.mock.method(OAuth2Client.prototype, 'getToken', async () => ({ tokens: { id_token: token } }));
  t.mock.method(OAuth2Client.prototype, 'getFederatedSignonCertsAsync', async () => ({
    certs: { 'test-key': publicKey.export({ type: 'spki', format: 'pem' }) },
  }));
  const google = createGoogleAuth({
    clientId: 'test-client', clientSecret: 'test-secret', redirectUri: 'http://localhost:3456/api/auth/google/callback',
  });
  const finish = () => google.finish({ code: 'test-code', verifier: 'test-verifier', nonce });
  assert.deepEqual(await finish(), { authoritative: true, email: 'verified@gmail.com', subject: 'google-subject' });
  for (const invalid of [
    sign({}, untrusted), sign({ iss: 'https://attacker.invalid' }), sign({ aud: 'different-client' }),
    sign({ exp: seconds - 1 }), sign({ nonce: 'other-nonce' }), sign({ email_verified: false }),
  ]) {
    token = invalid;
    await assert.rejects(finish);
  }
});

test('Mocked Kick OAuth links from the verified dashboard, encrypts and refreshes tokens, and enforces ownership', async (t) => {
  const revoked = [];
  let kickUserId = '1234';
  const kickOAuth = {
    async exchangeKickCode({ code, codeVerifier }) {
      assert.match(codeVerifier, /^[\w-]{43}$/);
      assert.equal(code, 'kick-code');
      return { access_token: 'old-access', refresh_token: 'old-refresh', expires_in: 1, scope: 'user:read' };
    },
    async fetchKickUserAndChannel() {
      return { kickUserId, slug: 'creator', username: 'KickCreator', avatarUrl: 'https://example.com/avatar.png' };
    },
    async subscribeKickEvents() {},
    async revokeKickToken(token, kind) { revoked.push({ token, kind }); },
  };
  const f = await fixture(t, { kickOAuth });
  await f.app.db.setSetting('kickClientId', 'mock-kick-id');
  await f.app.db.setKickClientSecret('mock-kick-secret');
  const owner = await f.verified('owner@example.net');
  const other = await f.verified('other@example.net');
  const original = (await (await f.request('/api/me', { session: owner })).json()).streamer;
  assert.equal((await f.post('/api/auth/kick/start', {})).status, 401);
  assert.equal((await f.request('/api/auth/kick/login?invite=old-share')).status, 410);
  async function start(session, streamerId) {
    const response = await f.post('/api/auth/kick/start', { streamerId }, session);
    assert.equal(response.status, 200);
    const authorization = new URL((await response.json()).authorizationUrl);
    assert.equal(authorization.hostname, 'id.kick.com');
    assert.equal(authorization.searchParams.get('code_challenge_method'), 'S256');
    return { state: authorization.searchParams.get('state'), bound: cookie(response, 'kb_kick') };
  }
  function finish(flow, session) {
    return f.request('/api/auth/kick/callback?state=' + flow.state + '&code=kick-code', {
      session: joinCookies(session, flow.bound),
    });
  }
  const flow = await start(owner);
  assert.match((await finish(flow, other)).headers.get('location'), /kick_failed/);
  assert.match((await finish(flow, owner)).headers.get('location'), /kick_linked/);
  assert.match((await finish(flow, owner)).headers.get('location'), /kick_failed/);
  const account = (await (await f.request('/api/me', { session: owner })).json()).streamer;
  assert.equal(account.id, original.id);
  assert.equal(account.overlay_key, original.overlay_key);
  assert.equal(account.username, 'KickCreator');
  assert.equal(account.kick_connected, true);
  assert.ok(account.kick_linked_at);
  assert.ok(!('access_token' in account));
  assert.match((await finish(await start(other), other)).headers.get('location'), /kick_in_use/);
  const reconnect = await start(owner, account.id);
  kickUserId = '5678';
  assert.match((await finish(reconnect, owner)).headers.get('location'), /kick_wrong_account/);
  kickUserId = '1234';
  assert.equal((await f.post('/api/auth/kick/disconnect', { streamerId: account.id, confirm: true }, other)).status, 404);
  assert.equal((await f.post('/api/auth/kick/disconnect', { streamerId: account.id }, owner)).status, 400);

  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    if (url === 'https://id.kick.com/oauth/token') {
      return Promise.resolve(Response.json({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600 }));
    }
    return realFetch(url, options);
  };
  try {
    const stored = await f.app.db.getStreamerById(account.id);
    assert.equal(await getValidStreamerToken(f.app.db, stored, { clientId: 'id', clientSecret: 'secret' }), 'new-access');
  } finally {
    globalThis.fetch = realFetch;
  }
  const sql = createClient({ url: f.file });
  try {
    const result = await sql.execute({ sql: 'SELECT access_token, refresh_token FROM streamers WHERE id = ?', args: [account.id] });
    assert.match(result.rows[0].access_token, /^v1:/);
    assert.match(result.rows[0].refresh_token, /^v1:/);
  } finally { sql.close(); }
  assert.equal((await f.post('/api/auth/kick/disconnect', { streamerId: account.id, confirm: true }, owner)).status, 200);
  assert.deepEqual(revoked, [{ token: 'new-access', kind: 'access_token' }, { token: 'new-refresh', kind: 'refresh_token' }]);
  assert.equal((await f.app.db.getStreamerById(account.id)).access_token, '');
});

test('Production uses HTTPS, origin checks and host-bound secure cookies', async (t) => {
  const config = {
    NODE_ENV: 'production', TRUST_PROXY: '1', PUBLIC_BASE_URL: 'https://studio.example.net',
    OTP_SECRET: 'e'.repeat(64), SESSION_SECRET: 'a'.repeat(64), TOKEN_ENCRYPTION_KEY: 'b'.repeat(64), ALLOW_ACCOUNTS: '1',
  };
  const previous = Object.fromEntries(Object.keys(config).map((name) => [name, process.env[name]]));
  Object.assign(process.env, config);
  t.after(() => {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  const f = await fixture(t);
  assert.equal((await f.request('/login')).headers.get('location'), 'https://studio.example.net/login');
  const secure = { 'X-Forwarded-Proto': 'https', Origin: 'https://studio.example.net' };
  const email = 'secure@example.net';
  const response = await f.request('/api/auth/register', { body: { email, password }, headers: secure });
  assert.equal(response.status, 202, await response.text());
  assert.match(response.headers.getSetCookie()[0], /^__Host-kb_verify=.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1800; Secure$/);
  const pending = cookie(response, '__Host-kb_verify');
  const code = f.codeFor(email, 'verify');
  const forged = await f.request('/api/auth/email/verify', { body: { code }, headers: secure, session: pending.replace('__Host-', '') });
  assert.equal(forged.status, 401);
  const success = await f.request('/api/auth/email/verify', { body: { code }, headers: secure, session: pending });
  assert.equal(success.status, 200);
  assert.match(success.headers.get('strict-transport-security'), /max-age=/);
  assert.ok(cookie(success, '__Host-kb_user'));
  assert.equal((await f.request('/api/me', { headers: secure, session: cookie(success, '__Host-kb_user') })).status, 200);
});
