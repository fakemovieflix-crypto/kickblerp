import { digestToken } from './auth-crypto.mjs';

export async function createAuthStore({ run, get, client, addColumnIfMissing }) {
  await addColumnIfMissing('users', 'email_verified_at', 'INTEGER');
  await addColumnIfMissing('users', 'updated_at', 'INTEGER');
  await addColumnIfMissing('users', 'auth_version', 'INTEGER NOT NULL DEFAULT 0');
  await client.executeMultiple(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_nocase ON users(email COLLATE NOCASE);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_owner ON user_sessions(user_id);
    CREATE TABLE IF NOT EXISTS moderator_sessions (id TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS external_identities (
      provider TEXT NOT NULL, provider_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL, linked_at INTEGER NOT NULL, PRIMARY KEY(provider, provider_id), UNIQUE(provider, user_id)
    );
    CREATE TABLE IF NOT EXISTS auth_challenges (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, purpose TEXT NOT NULL CHECK(purpose IN ('verify','reset')),
      otp_hash TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
      used_at INTEGER, grant_hash TEXT, grant_expires_at INTEGER, PRIMARY KEY(user_id, purpose)
    );
    CREATE TABLE IF NOT EXISTS auth_oauth (
      state_hash TEXT PRIMARY KEY, provider TEXT NOT NULL, browser_hash TEXT NOT NULL, session_hash TEXT NOT NULL,
      verifier TEXT NOT NULL, nonce TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auth_oauth_expiry ON auth_oauth(expires_at);
    CREATE TABLE IF NOT EXISTS auth_limits (
      key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_auth_limits_expiry ON auth_limits(expires_at);
  `);
  await addColumnIfMissing('auth_oauth', 'target_id', "TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing('auth_challenges', 'code_fingerprint', "TEXT NOT NULL DEFAULT ''");

  function usableGrant(purpose) {
    return `EXISTS (SELECT 1 FROM auth_challenges WHERE user_id = users.id AND purpose = '${purpose}'
      AND grant_hash = ? AND grant_expires_at > ?)`;
  }

  return {
    async rate(key, limit, windowMs, now) {
      const row = await get(`
        INSERT INTO auth_limits(key, count, expires_at) VALUES (?, 1, ?)
        ON CONFLICT(key) DO UPDATE SET count = CASE WHEN expires_at <= ? THEN 1 ELSE count + 1 END,
          expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END
        RETURNING count, expires_at`, [key, now + windowMs, now, now]);
      return row.count > limit ? Math.max(1, Math.ceil((row.expires_at - now) / 1000)) : 0;
    },
    async prune(now) {
      await client.batch([
        { sql: 'DELETE FROM auth_limits WHERE expires_at <= ?', args: [now] },
        { sql: 'DELETE FROM auth_oauth WHERE expires_at <= ?', args: [now] },
        { sql: 'DELETE FROM user_sessions WHERE expires_at <= ?', args: [now] },
        { sql: 'DELETE FROM moderator_sessions WHERE expires_at <= ?', args: [now] },
        { sql: 'DELETE FROM auth_challenges WHERE expires_at <= ? AND COALESCE(grant_expires_at, 0) <= ?', args: [now, now] },
      ], 'write');
    },
    async createModeratorSession(id, expiresAt) {
      await run('INSERT INTO moderator_sessions VALUES (?, ?)', [id, expiresAt]);
    },
    getModeratorSession(id, now) {
      return get('SELECT id FROM moderator_sessions WHERE id = ? AND expires_at > ?', [id, now]);
    },
    async deleteModeratorSession(id) {
      await run('DELETE FROM moderator_sessions WHERE id = ?', [id]);
    },
    async issueOtp(userId, purpose, otpHash, fingerprint, now) {
      return get(`
        INSERT INTO auth_challenges(user_id, purpose, otp_hash, code_fingerprint, created_at, expires_at)
        SELECT :user, :purpose, :otp, :fingerprint, :now, :expires
        WHERE NOT EXISTS (SELECT 1 FROM auth_challenges
          WHERE user_id = :user AND purpose != :purpose AND code_fingerprint = :fingerprint AND expires_at > :now)
        ON CONFLICT(user_id, purpose) DO UPDATE SET otp_hash = excluded.otp_hash, created_at = excluded.created_at,
          code_fingerprint = excluded.code_fingerprint, expires_at = excluded.expires_at, attempts = 0,
          used_at = NULL, grant_hash = NULL, grant_expires_at = NULL
        WHERE created_at <= :cooldown AND otp_hash != excluded.otp_hash RETURNING created_at`,
      { user: userId, purpose, otp: otpHash, fingerprint, now, expires: now + 300000, cooldown: now - 60000 });
    },
    async otpCoolingDown(userId, purpose, now) {
      return Boolean(await get('SELECT 1 FROM auth_challenges WHERE user_id = ? AND purpose = ? AND created_at > ?', [userId, purpose, now - 60000]));
    },
    async invalidateOtp(userId, purpose, otpHash) {
      await run('DELETE FROM auth_challenges WHERE user_id = ? AND purpose = ? AND otp_hash = ? AND used_at IS NULL',
        [userId, purpose, otpHash]);
    },
    async verifyOtp(userId, purpose, otpHash, grantHash, now) {
      return get(`
        UPDATE auth_challenges SET attempts = attempts + 1,
          used_at = CASE WHEN otp_hash = :otp THEN :now ELSE NULL END,
          grant_hash = CASE WHEN otp_hash = :otp THEN :grant ELSE NULL END,
          grant_expires_at = CASE WHEN otp_hash = :otp THEN :expires ELSE NULL END
        WHERE user_id = :user AND purpose = :purpose AND used_at IS NULL AND expires_at > :now AND attempts < 5
        RETURNING used_at`, { user: userId, purpose, otp: otpHash, grant: grantHash, now, expires: now + 300000 });
    },
    async activate(userId, grantHash, now) {
      const row = await get(`
        UPDATE users SET email_verified_at = ?, updated_at = ?
        WHERE id = ? AND email_verified_at IS NULL AND ${usableGrant('verify')} RETURNING id, auth_version`,
      [now, now, userId, grantHash, now]);
      if (row) await run("UPDATE auth_challenges SET grant_hash = NULL, grant_expires_at = NULL WHERE user_id = ? AND purpose = 'verify' AND grant_hash = ?", [userId, grantHash]);
      return row;
    },
    async resetPassword(userId, grantHash, passwordHash, now) {
      const args = [userId, grantHash, now];
      const [updated] = await client.batch([
        { sql: `UPDATE users SET password_hash = ?, email_verified_at = COALESCE(email_verified_at, ?),
          updated_at = ?, auth_version = auth_version + 1 WHERE id = ? AND ${usableGrant('reset')}`,
          args: [passwordHash, now, now, ...args] },
        { sql: `DELETE FROM user_sessions WHERE user_id IN (SELECT id FROM users WHERE id = ? AND ${usableGrant('reset')})`, args },
        { sql: `DELETE FROM auth_challenges WHERE user_id IN (SELECT id FROM users WHERE id = ? AND ${usableGrant('reset')})`, args },
      ], 'write');
      return updated.rowsAffected === 1;
    },
    async saveOAuth(provider, state, browser, session, verifier, nonce, now, targetId = '') {
      await run('INSERT INTO auth_oauth (state_hash, provider, browser_hash, session_hash, verifier, nonce, expires_at, target_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [digestToken(state), provider, digestToken(browser), session ? digestToken(session) : '', verifier, nonce, now + 600000, targetId]);
    },
    async takeOAuth(provider, state, browser, session, now) {
      if (!state || !browser) return null;
      return get(`DELETE FROM auth_oauth WHERE state_hash = ? AND provider = ? AND browser_hash = ?
        AND session_hash = ? AND expires_at > ? RETURNING verifier, nonce, target_id`,
      [digestToken(state), provider, digestToken(browser), session ? digestToken(session) : '', now]);
    },
    findGoogle(subject) {
      return get("SELECT u.* FROM external_identities i JOIN users u ON u.id = i.user_id WHERE i.provider = 'google' AND i.provider_id = ?", [subject]);
    },
    async linkGoogle(user, sessionId, subject, email, now) {
      const guard = `EXISTS (SELECT 1 FROM user_sessions s WHERE s.id = ? AND s.user_id = users.id AND s.expires_at > ?)`;
      const sessionHash = digestToken(sessionId);
      const params = [user.id, user.auth_version, sessionHash, now];
      const [linked] = await client.batch([
        { sql: `INSERT INTO external_identities SELECT 'google', ?, id, ?, ? FROM users
          WHERE id = ? AND auth_version = ? AND email_verified_at IS NOT NULL AND ${guard}`, args: [subject, email, now, ...params] },
        { sql: `UPDATE users SET auth_version = auth_version + 1, updated_at = ?
          WHERE id = ? AND auth_version = ? AND ${guard}
          AND EXISTS (SELECT 1 FROM external_identities WHERE provider = 'google' AND provider_id = ? AND user_id = users.id AND linked_at = ?)`,
          args: [now, ...params, subject, now] },
        { sql: `DELETE FROM user_sessions WHERE user_id IN (SELECT id FROM users WHERE id = ? AND auth_version = ?
          AND EXISTS (SELECT 1 FROM external_identities WHERE provider = 'google' AND provider_id = ? AND user_id = users.id AND linked_at = ?))`,
          args: [user.id, user.auth_version + 1, subject, now] },
      ], 'write');
      return linked.rowsAffected === 1;
    },
    async hasGoogle(userId) {
      return Boolean(await get("SELECT 1 FROM external_identities WHERE user_id = ? AND provider = 'google'", [userId]));
    },
    async attachGoogle(userId, subject, email, now, clearPassword = false) {
      const statements = [
        {
          sql: `INSERT INTO external_identities (provider, provider_id, user_id, email, linked_at)
                SELECT 'google', ?, id, ?, ? FROM users
                WHERE id = ? AND NOT EXISTS (SELECT 1 FROM external_identities WHERE user_id = users.id AND provider = 'google')`,
          args: [subject, email, now, userId],
        },
        clearPassword
          ? {
              sql: `UPDATE users SET password_hash = '', email_verified_at = COALESCE(email_verified_at, ?),
                    updated_at = ?, auth_version = auth_version + 1
                    WHERE id = ? AND EXISTS (SELECT 1 FROM external_identities WHERE provider = 'google' AND provider_id = ? AND user_id = users.id)`,
              args: [now, now, userId, subject],
            }
          : {
              sql: `UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ?
                    WHERE id = ? AND EXISTS (SELECT 1 FROM external_identities WHERE provider = 'google' AND provider_id = ? AND user_id = users.id)`,
              args: [now, now, userId, subject],
            },
      ];
      if (clearPassword) {
        statements.push(
          { sql: 'DELETE FROM user_sessions WHERE user_id = ?', args: [userId] },
          { sql: 'DELETE FROM auth_challenges WHERE user_id = ?', args: [userId] }
        );
      }
      await client.batch(statements, 'write');
      return get("SELECT u.* FROM external_identities i JOIN users u ON u.id = i.user_id WHERE i.provider = 'google' AND i.provider_id = ? AND u.id = ?", [subject, userId]);
    },
  };
}
