import crypto from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { createPkcePair } from './kick-api.mjs';
import { digestToken, hashPassword, keyedDigest, normalizeEmail, passwordError, randomToken } from './auth-crypto.mjs';

const RESET_MESSAGE = 'If an account exists with this email address, a password reset code has been sent.';
const BAD_CODE = 'The code is invalid, expired, or has been used. Request a new code if needed.';
const MINUTE = 60000;
const SESSION_AGE = 7 * 86400;
const pages = new Set(['/login', '/register', '/verify-email', '/forgot-password', '/reset-code', '/reset-password']);
const cookieNames = { verify: 'kb_verify', recovery: 'kb_recover', reset: 'kb_reset', google: 'kb_google' };

export function createMailer({ apiKey, brevoApiKey, from }) {
  if ((!apiKey && !brevoApiKey) || !from) return null;
  let brevoSender;
  if (brevoApiKey) {
    const match = /^([^<>\r\n]*)<([^<>\r\n]+)>$/.exec(from.trim());
    const email = normalizeEmail(match ? match[2] : from);
    if (!email) throw new Error('EMAIL_FROM must be a valid Brevo sender address.');
    brevoSender = { name: match?.[1].trim() || 'KickBlerp', email };
  }
  return async ({ to, purpose, code }) => {
    const subject = purpose === 'verify' ? 'Verify your KickBlerp email' :
      purpose === 'reset' ? 'Reset your KickBlerp password' : 'Your KickBlerp password was changed';
    const notice = purpose === 'changed'
      ? 'If you did not make this change, reset your password immediately and review your account.'
      : 'This code expires in 5 minutes. If you did not request it, ignore this email. Never share the code.';
    const text = ['KickBlerp Studio', subject, code && 'Your code is ' + code, notice].filter(Boolean).join('\n\n');
    const html = `<main style="max-width:520px;margin:auto;padding:28px;background:#10131e;color:#f1f5f9;font-family:Arial,sans-serif;border-radius:12px">
      <p style="color:#53fc18;font-weight:bold">KickBlerp Studio</p><h1 style="font-size:23px">${subject}</h1>
      ${code ? `<p style="font-size:32px;letter-spacing:8px;font-weight:bold">${code}</p>` : ''}<p>${notice}</p></main>`;
    const url = brevoSender ? 'https://api.brevo.com/v3/smtp/email' : 'https://api.resend.com/emails';
    const auth = brevoSender ? { 'api-key': brevoApiKey } : { Authorization: 'Bearer ' + apiKey };
    const message = brevoSender
      ? { sender: brevoSender, to: [{ email: to }], subject, textContent: text, htmlContent: html }
      : { from, to: [to], subject, text, html };
    const result = await fetch(url, {
      method: 'POST', signal: AbortSignal.timeout(10000), redirect: 'error',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
    });
    if (!result.ok) throw new Error('Transactional email provider rejected the message');
  };
}

export function createGoogleAuth({ clientId, clientSecret, redirectUri }) {
  if (!clientId || !clientSecret || !redirectUri) return null;
  const client = new OAuth2Client({ clientId, clientSecret, redirectUri, transporterOptions: { timeout: 10000 } });
  return {
    start({ state, challenge, nonce }) {
      const url = new URL(client.generateAuthUrl({
        scope: ['openid', 'email'], state, code_challenge: challenge, code_challenge_method: 'S256',
        prompt: 'select_account',
      }));
      url.searchParams.set('nonce', nonce);
      return url.toString();
    },
    async finish({ code, verifier, nonce }) {
      const { tokens } = await client.getToken({ code, codeVerifier: verifier });
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      const claims = ticket.getPayload();
      const email = normalizeEmail(claims?.email);
      if (claims?.nonce !== nonce || claims?.email_verified !== true || !email ||
          !Number.isFinite(claims.exp) || claims.exp <= Date.now() / 1000 ||
          !/^[A-Za-z0-9_-]{1,255}$/.test(claims.sub || '') || (claims.azp && claims.azp !== clientId)) {
        throw new Error('Invalid Google identity');
      }
      return { email, subject: claims.sub, authoritative: email.endsWith('@gmail.com') || Boolean(claims.hd) };
    },
  };
}

export function createAccountRoutes({
  db, secret, mailer, google, allowAccounts, cookie, parseCookies, reply, redirect, readJson, page, ip,
  audit = (event) => console.info('[auth] ' + event), clock = Date.now,
}) {
  let nextPrune = 0;
  const digest = (...parts) => keyedDigest(secret, ...parts);

  function pack(name, data, seconds) {
    const value = Buffer.from(JSON.stringify({ ...data, expiry: clock() + seconds * 1000 })).toString('base64url');
    return value + '.' + digest('cookie', name, value);
  }
  function unpack(cookies, name) {
    const [value, mac, extra] = (cookies[name] || '').split('.');
    if (!value || !/^[a-f0-9]{64}$/.test(mac || '') || extra !== undefined ||
        !crypto.timingSafeEqual(Buffer.from(mac, 'hex'), Buffer.from(digest('cookie', name, value), 'hex'))) return null;
    try {
      const data = JSON.parse(Buffer.from(value, 'base64url').toString());
      return data.expiry > clock() ? data : null;
    } catch {
      return null;
    }
  }
  const setCookie = (req, name, data, seconds) => cookie(req, name, pack(name, data, seconds), seconds);
  const clear = (req, name) => cookie(req, name, '', 0);

  async function rate(req, key, limit, window = 10 * MINUTE) {
    const now = clock();
    if (now >= nextPrune) {
      nextPrune = now + 60 * MINUTE;
      await db.auth.prune(now);
    }
    return db.auth.rate(digest('limit', key), limit, window, now);
  }

  function tooMany(res, seconds) {
    reply(res, 429, { error: 'Too many requests. Please try again later.', retryAfter: seconds }, { 'Retry-After': String(seconds) });
  }

  async function issue(user, purpose) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const now = clock();
      const code = String(crypto.randomInt(1000000)).padStart(6, '0');
      const otpHash = digest('otp', user.id, purpose, code);
      const issued = await db.auth.issueOtp(user.id, purpose, otpHash, digest('otp-value', user.id, code), now);
      if (!issued) {
        if (await db.auth.otpCoolingDown(user.id, purpose, now)) return false;
        continue;
      }
      try {
        await mailer({ to: user.email, purpose, code });
      } catch {
        await db.auth.invalidateOtp(user.id, purpose, otpHash);
        throw new Error('Verification email delivery failed');
      }
      audit('otp.sent.' + purpose);
      return true;
    }
    throw new Error('Could not generate a distinct verification code');
  }

  async function startVerification(req, user) {
    if (!mailer) return null;
    await issue(user, 'verify');
    return setCookie(req, cookieNames.verify, { id: user.id, version: user.auth_version }, 1800);
  }

  async function sessionCookie(req, user, previous) {
    const id = await db.createUserSession(user.id, user.auth_version);
    if (!id) return null;
    if (previous) await db.deleteUserSession(previous);
    return cookie(req, 'kb_user', id, SESSION_AGE);
  }

  async function handle(req, res, url, user) {
    const route = url.pathname;
    const method = req.method;
    const cookies = parseCookies(req);
    if (method === 'GET' && pages.has(route)) {
      if (user && route !== '/reset-password') return redirect(res, '/');
      if (route === '/verify-email' && !unpack(cookies, cookieNames.verify)) return redirect(res, '/login');
      if ((route === '/reset-password' && !unpack(cookies, cookieNames.reset)) ||
          (route === '/reset-code' && !unpack(cookies, cookieNames.recovery))) return redirect(res, '/forgot-password');
      return page(res, route, Boolean(google && allowAccounts), url.searchParams.get('status') || '');
    }
    if (method === 'POST' && route === '/api/auth/user/logout') {
      await db.deleteUserSession(cookies.kb_user);
      audit('logout');
      return reply(res, 200, { ok: true }, { 'Set-Cookie': clear(req, 'kb_user') });
    }

    if (method === 'GET' && ['/api/auth/google/start', '/api/auth/google/link', '/api/auth/google/callback'].includes(route)) {
      const callback = route.endsWith('/callback');
      const linking = route.endsWith('/link');
      if (!google || (!allowAccounts && !linking && !callback) || (linking && !user)) return redirect(res, '/login?status=google_unavailable');
      const limited = await rate(req, 'google:' + ip(req), 40);
      if (limited) return tooMany(res, limited);
      const session = user ? cookies.kb_user : '';
      if (!callback) {
        if (user && !linking) return redirect(res, '/');
        const { verifier, challenge, state } = createPkcePair();
        const browser = randomToken();
        const nonce = randomToken();
        await db.auth.saveOAuth('google', state, browser, session, verifier, nonce, clock());
        return redirect(res, google.start({ state, challenge, nonce }), cookie(req, cookieNames.google, browser, 600));
      }
      const clearBrowser = clear(req, cookieNames.google);
      const entry = await db.auth.takeOAuth('google', url.searchParams.get('state'), cookies[cookieNames.google], session, clock());
      const code = url.searchParams.get('code');
      if (!entry || !code || url.searchParams.has('error')) {
        return redirect(res, (user ? '/' : '/login') + '?status=google_failed', clearBrowser);
      }
      try {
        const profile = await google.finish({ code, verifier: entry.verifier, nonce: entry.nonce });
        let account = await db.auth.findGoogle(profile.subject);
        if (user) {
          if (account && user.id !== account.id) return redirect(res, '/?status=google_in_use', clearBrowser);
          if (profile.email !== user.email) return redirect(res, '/?status=google_email_mismatch', clearBrowser);
          if (!account) {
            if (!(await db.auth.linkGoogle(user, session, profile.subject, profile.email, clock()))) {
              return redirect(res, '/login?status=google_failed', clearBrowser);
            }
            account = await db.getUserById(user.id);
            audit('google.linked');
          }
          const sid = await sessionCookie(req, account, cookies.kb_user);
          return redirect(res, '/?status=google_linked', sid ? [clearBrowser, sid] : clearBrowser);
        }
        if (!account) {
          if (!allowAccounts) return redirect(res, '/login?status=google_unavailable', clearBrowser);
          const existing = await db.getUserByEmail(profile.email);
          if (existing) {
            if (!profile.authoritative || (await db.auth.hasGoogle(existing.id))) {
              return redirect(res, '/login?status=google_sign_in_first', clearBrowser);
            }
            account = await db.auth.attachGoogle(
              existing.id,
              profile.subject,
              profile.email,
              clock(),
              !existing.email_verified_at
            );
            if (!account) return redirect(res, '/login?status=google_failed', clearBrowser);
            audit('google.attached');
          } else {
            if (!profile.authoritative) return redirect(res, '/register?status=google_sign_in_first', clearBrowser);
            account = await db.createUser({ email: profile.email, googleSubject: profile.subject, emailVerified: true });
          }
        }
        if (!account.email_verified_at) {
          const pending = await startVerification(req, account);
          if (!pending) return redirect(res, '/login?status=google_unavailable', clearBrowser);
          return redirect(res, '/verify-email', [clearBrowser, pending]);
        }
        const sid = await sessionCookie(req, account, cookies.kb_user);
        if (!sid) return redirect(res, '/login?status=google_failed', clearBrowser);
        audit('login.google');
        return redirect(res, '/', [clearBrowser, sid]);
      } catch {
        audit('google.failed');
        return redirect(res, (user ? '/' : '/login') + '?status=google_failed', clearBrowser);
      }
    }

    const actions = ['/api/auth/register', '/api/auth/login', '/api/auth/email/resend', '/api/auth/email/verify',
      '/api/auth/password/request', '/api/auth/password/verify', '/api/auth/password/reset'];
    if (method !== 'POST' || !actions.includes(route)) return false;
    const limited = await rate(req, route + ':ip:' + ip(req), route.endsWith('/login') ? 30 : 20);
    if (limited) return tooMany(res, limited);
    const body = await readJson(req);
    const email = normalizeEmail(body?.email ?? (route === '/api/auth/password/request' ?
      unpack(cookies, cookieNames.recovery)?.email : ''));

    if (route === '/api/auth/register' || route === '/api/auth/login') {
      if (!email) return reply(res, 400, { error: 'Enter a valid email address.' });
      const accountLimit = await rate(req, route + ':account:' + email, route.endsWith('/login') ? 10 : 5);
      if (accountLimit) return tooMany(res, accountLimit);
      if (route.endsWith('/register')) {
        if (!allowAccounts) return reply(res, 403, { error: 'Account registration is disabled.' });
        if (!mailer) return reply(res, 503, { error: 'Email verification is temporarily unavailable.' });
        const error = passwordError(body.password);
        if (error) return reply(res, 400, { error });
        try {
          const account = await db.createUser({ email, password: body.password, displayName: body.displayName });
          const pending = await startVerification(req, account);
          audit('registration.pending');
          return reply(res, 202, { next: '/verify-email', resendAfter: 60 }, { 'Set-Cookie': pending });
        } catch (err) {
          if (err.status === 409) return reply(res, 409, { error: 'An account with this email already exists. Sign in or reset your password.' });
          audit('registration.delivery_failed');
          return reply(res, 503, { error: 'Could not finish registration. If you already registered, sign in to request a code.' });
        }
      }
      const account = await db.verifyUserCredentials(email, body.password);
      if (!account) {
        audit('login.rejected');
        return reply(res, 401, { error: 'Incorrect email or password.' });
      }
      if (!account.email_verified_at) {
        try {
          const pending = await startVerification(req, account);
          if (pending) return reply(res, 202, { next: '/verify-email', resendAfter: 60 }, { 'Set-Cookie': pending });
        } catch { audit('verification.delivery_failed'); }
        return reply(res, 503, { error: 'Email verification is temporarily unavailable.' });
      }
      const sid = await sessionCookie(req, account, cookies.kb_user);
      if (!sid) return reply(res, 401, { error: 'Your password changed. Sign in again.' });
      audit('login.password');
      return reply(res, 200, { next: '/' }, { 'Set-Cookie': sid });
    }

    if (route === '/api/auth/password/request') {
      if (!email) return reply(res, 400, { error: 'Enter a valid email address.' });
      if (!mailer) return reply(res, 503, { error: 'Password recovery is temporarily unavailable.' });
      const limitedAccount = await rate(req, route + ':account:' + email, 5, 60 * MINUTE);
      const account = limitedAccount ? null : await db.getUserByEmail(email);
      if (account) setImmediate(() => issue(account, 'reset').catch(() => audit('reset.delivery_failed')));
      return reply(res, 202, { message: RESET_MESSAGE, next: '/reset-code', resendAfter: 60 }, {
        'Set-Cookie': setCookie(req, cookieNames.recovery, { email }, 1800),
      });
    }

    if (route === '/api/auth/password/reset') {
      const reset = unpack(cookies, cookieNames.reset);
      if (!reset) return reply(res, 401, { error: 'Verify a password reset code first.' });
      const error = passwordError(body.password);
      if (error || body.password !== body.confirmPassword) return reply(res, 400, { error: error || 'The passwords do not match.' });
      const passwordHash = await hashPassword(body.password);
      if (!(await db.auth.resetPassword(reset.id, digestToken(reset.grant), passwordHash, clock()))) {
        return reply(res, 401, { error: 'Reset authorization expired or was already used.' });
      }
      const account = await db.getUserById(reset.id);
      if (mailer) await mailer({ to: account.email, purpose: 'changed' }).catch(() => audit('password.changed_notification_failed'));
      audit('password.reset');
      return reply(res, 200, { next: '/login?status=password_reset' }, {
        'Set-Cookie': [clear(req, cookieNames.reset), clear(req, cookieNames.recovery), clear(req, 'kb_user')],
      });
    }

    const isReset = route === '/api/auth/password/verify';
    const context = unpack(cookies, isReset ? cookieNames.recovery : cookieNames.verify);
    const account = isReset ? await db.getUserByEmail(context?.email || '') :
      (context ? await db.getUserById(context.id) : null);
    if (!isReset && (!account || account.email_verified_at || context.version !== account.auth_version)) {
      return reply(res, 401, { error: 'Sign in again to request email verification.' });
    }
    const purpose = isReset ? 'reset' : 'verify';
    const limit = await rate(req, route + ':account:' + (account?.id || context?.email || ip(req)), 10);
    if (limit) return tooMany(res, limit);
    if (route.endsWith('/resend')) {
      if (!mailer) return reply(res, 503, { error: 'Email verification is temporarily unavailable.' });
      try {
        if (!(await issue(account, purpose))) return tooMany(res, 60);
        return reply(res, 200, { message: 'Verification code sent.', resendAfter: 60 });
      } catch {
        audit('verification.delivery_failed');
        return reply(res, 503, { error: 'Could not send the code. Try again shortly.' });
      }
    }
    const grant = randomToken();
    const grantHash = digestToken(grant);
    const code = typeof body.code === 'string' && /^\d{6}$/.test(body.code) ? body.code : 'invalid';
    const result = account && await db.auth.verifyOtp(account.id, purpose, digest('otp', account.id, purpose, code), grantHash, clock());
    if (!result?.used_at) {
      audit('otp.rejected.' + purpose);
      return reply(res, 400, { error: BAD_CODE });
    }
    if (isReset) {
      return reply(res, 200, { next: '/reset-password' }, {
        'Set-Cookie': setCookie(req, cookieNames.reset, { id: account.id, grant }, 300),
      });
    }
    const verified = await db.auth.activate(account.id, grantHash, clock());
    const sid = verified && await sessionCookie(req, verified, cookies.kb_user);
    if (!sid) return reply(res, 400, { error: BAD_CODE });
    audit('email.verified');
    return reply(res, 200, { next: '/?status=email_verified' }, { 'Set-Cookie': [sid, clear(req, cookieNames.verify)] });
  }

  return { handle, rate, tooMany, audit };
}
