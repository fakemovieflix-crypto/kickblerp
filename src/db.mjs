import { createClient } from '@libsql/client';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureBuiltinSounds } from './synth.mjs';
import { createDelegateStore } from './delegates.mjs';
import { createAuthStore } from './auth-store.mjs';
import { digestToken, hashPassword, normalizeEmail, passwordError, randomToken, verifyPassword } from './auth-crypto.mjs';

function toPlainRow(columns, row) {
  if (!row) return undefined;
  const obj = {};
  for (const col of columns) {
    const val = row[col];
    obj[col] = typeof val === 'bigint' ? Number(val) : val;
  }
  return obj;
}

export async function createDatabase({ dataDir, audioDir, uploadsDir, tursoUrl, tursoAuthToken, vault }) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(audioDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  const resolvedUrl = String(tursoUrl ?? process.env.TURSO_DATABASE_URL ?? '').trim();
  const resolvedToken = String(tursoAuthToken ?? process.env.TURSO_AUTH_TOKEN ?? '').trim();
  const dbPath = path.resolve(dataDir, 'kickblerp.db');
  const localFileUrl = `file:${dbPath.replace(/\\/g, '/')}`;

  const client = createClient(
    resolvedUrl
      ? { url: resolvedUrl, authToken: resolvedToken || undefined }
      : { url: localFileUrl }
  );

  const run = (sql, args = []) => client.execute({ sql, args });
  const get = async (sql, args = []) => {
    const res = await client.execute({ sql, args });
    return res.rows.length ? toPlainRow(res.columns, res.rows[0]) : undefined;
  };
  const all = async (sql, args = []) => {
    const res = await client.execute({ sql, args });
    return res.rows.map((r) => toPlainRow(res.columns, r));
  };

  if (!resolvedUrl) {
    try {
      await run('PRAGMA journal_mode = WAL;');
    } catch {
      // ignore if unsupported
    }
  }
  try {
    await run('PRAGMA foreign_keys = ON;');
  } catch {
    // ignore if unsupported
  }

  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      invite_code TEXT NOT NULL UNIQUE,
      active_streamer_id TEXT DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS streamers (
      id TEXT PRIMARY KEY,
      user_id TEXT DEFAULT '',
      kick_user_id TEXT UNIQUE,
      username TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      avatar_url TEXT DEFAULT '',
      access_token TEXT DEFAULT '',
      refresh_token TEXT DEFAULT '',
      token_expires_at INTEGER DEFAULT 0,
      overlay_key TEXT NOT NULL UNIQUE,
      master_volume REAL DEFAULT 0.85,
      global_cooldown_sec INTEGER DEFAULT 0,
      queue_mode TEXT DEFAULT 'queue',
      alert_style TEXT DEFAULT 'neon-card',
      default_overlay_position TEXT DEFAULT 'top-center',
      sound_overlay_size INTEGER DEFAULT 100,
      gif_overlay_size INTEGER DEFAULT 100,
      sound_overlay_opacity INTEGER DEFAULT 100,
      gif_overlay_opacity INTEGER DEFAULT 100,
      hijack_overlay_opacity INTEGER DEFAULT 100,
      cinematic_overlay_opacity INTEGER DEFAULT 100,
      fun_overlay_opacity INTEGER DEFAULT 100,
      auto_accept_redemptions INTEGER DEFAULT 1,
      chat_commands_enabled INTEGER DEFAULT 1,
      bot_roast_enabled INTEGER NOT NULL DEFAULT 0,
      bot_smart_roast_enabled INTEGER NOT NULL DEFAULT 0,
      stream_fun_config TEXT NOT NULL DEFAULT '',
      combo_enabled INTEGER DEFAULT 1,
      combo_window_sec INTEGER DEFAULT 20,
      is_demo INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bot_chat_optouts (
      viewer_id TEXT PRIMARY KEY, username TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS bot_chat_optouts_username ON bot_chat_optouts(username);

    CREATE TABLE IF NOT EXISTS media_cleanup (
      id TEXT PRIMARY KEY, streamer_id TEXT NOT NULL, object_key TEXT NOT NULL,
      storage_id TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS media_cleanup_due ON media_cleanup(due);
    CREATE TABLE IF NOT EXISTS sounds (
      id TEXT PRIMARY KEY,
      streamer_id TEXT,
      title TEXT NOT NULL,
      category TEXT DEFAULT 'Custom',
      tags TEXT DEFAULT '',
      audio_url TEXT NOT NULL,
      image_url TEXT DEFAULT '',
      mime_type TEXT DEFAULT 'audio/mpeg',
      duration_ms INTEGER DEFAULT 3000,
      volume REAL DEFAULT 1.0,
      is_public INTEGER DEFAULT 1,
      is_builtin INTEGER DEFAULT 0,
      play_count INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (streamer_id) REFERENCES streamers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS rewards (
      id TEXT PRIMARY KEY,
      streamer_id TEXT NOT NULL,
      kick_reward_id TEXT DEFAULT '',
      title TEXT NOT NULL,
      cost INTEGER NOT NULL DEFAULT 100,
      description TEXT DEFAULT '',
      background_color TEXT DEFAULT '#53FC18',
      sound_id TEXT,
      chat_command TEXT DEFAULT '',
      tts_enabled INTEGER DEFAULT 0,
      tts_template TEXT DEFAULT '{input}',
      tts_voice TEXT DEFAULT 'hi-IN-SwaraNeural',
      tts_emotion TEXT DEFAULT 'normal',
      is_user_input_required INTEGER DEFAULT 0,
      is_enabled INTEGER DEFAULT 1,
      cooldown_sec INTEGER DEFAULT 5,
      user_cooldown_sec INTEGER DEFAULT 0,
      max_duration_sec INTEGER DEFAULT 15,
      alert_style TEXT DEFAULT 'inherit',
      overlay_position TEXT DEFAULT 'inherit',
      image_url TEXT DEFAULT '',
      is_mystery INTEGER DEFAULT 0,
      mystery_category TEXT DEFAULT 'All',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (streamer_id) REFERENCES streamers(id) ON DELETE CASCADE,
      FOREIGN KEY (sound_id) REFERENCES sounds(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS redemptions (
      id TEXT PRIMARY KEY,
      streamer_id TEXT NOT NULL,
      kick_redemption_id TEXT DEFAULT '',
      reward_id TEXT,
      reward_title TEXT NOT NULL,
      sound_id TEXT,
      sound_title TEXT DEFAULT '',
      redeemer_username TEXT NOT NULL,
      user_input TEXT DEFAULT '',
      cost INTEGER DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'accepted',
      source TEXT NOT NULL DEFAULT 'dashboard_test',
      created_at INTEGER NOT NULL,
      FOREIGN KEY (streamer_id) REFERENCES streamers(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_rewards_streamer ON rewards(streamer_id);
    CREATE INDEX IF NOT EXISTS idx_sounds_streamer ON sounds(streamer_id);
    CREATE INDEX IF NOT EXISTS idx_redemptions_streamer ON redemptions(streamer_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_redemptions_kick_id ON redemptions(kick_redemption_id);
  `);

  // Safe schema migrations for existing databases
  const addColumnIfMissing = async (table, column, definition) => {
    const cols = await all(`PRAGMA table_info(${table})`);
    if (!cols.some((c) => c.name === column)) {
      try { await run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`); }
      catch (error) {
        if (!(await all(`PRAGMA table_info(${table})`)).some((c) => c.name === column)) throw error;
      }
    }
  };
  await addColumnIfMissing('streamers', 'claim_pause', "TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing('streamers', 'claim_messages', "TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing('streamers', 'claim_notice_id', "TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing('streamers', 'happy_hour', "TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing('streamers', 'user_id', "TEXT DEFAULT ''");
  await run('CREATE INDEX IF NOT EXISTS idx_streamers_user ON streamers(user_id);');
  await addColumnIfMissing('streamers', 'bot_roast_enabled', 'INTEGER NOT NULL DEFAULT 0');
  await addColumnIfMissing('streamers', 'bot_smart_roast_enabled', 'INTEGER NOT NULL DEFAULT 0');
  await addColumnIfMissing('streamers', 'stream_fun_config', "TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing('streamers', 'combo_enabled', 'INTEGER DEFAULT 1');
  await addColumnIfMissing('streamers', 'combo_window_sec', 'INTEGER DEFAULT 20');
  await addColumnIfMissing('streamers', 'global_user_cooldown_sec', 'INTEGER DEFAULT 0');
  await addColumnIfMissing('streamers', 'reward_viewer_cooldown_sec', 'INTEGER DEFAULT 15');
  await addColumnIfMissing('streamers', 'reward_queue_limit', 'INTEGER DEFAULT 0');
  await addColumnIfMissing('streamers', 'default_overlay_position', "TEXT DEFAULT 'top-center'");
  await addColumnIfMissing('streamers', 'sound_overlay_size', 'INTEGER DEFAULT 100');
  await addColumnIfMissing('streamers', 'gif_overlay_size', 'INTEGER DEFAULT 100');
  await addColumnIfMissing('streamers', 'sound_overlay_opacity', 'INTEGER DEFAULT 100');
  await addColumnIfMissing('streamers', 'gif_overlay_opacity', 'INTEGER DEFAULT 100');
  await addColumnIfMissing('streamers', 'hijack_overlay_opacity', 'INTEGER DEFAULT 100');
  await addColumnIfMissing('streamers', 'cinematic_overlay_opacity', 'INTEGER DEFAULT 100');
  await addColumnIfMissing('streamers', 'fun_overlay_opacity', 'INTEGER DEFAULT 100');
  await addColumnIfMissing('rewards', 'fx_volume', 'REAL');
  await addColumnIfMissing('rewards', 'bass_db', 'REAL DEFAULT 0');
  await addColumnIfMissing('rewards', 'pitch_st', 'REAL DEFAULT 0');
  await addColumnIfMissing('rewards', 'user_cooldown_sec', 'INTEGER DEFAULT 0');
  await addColumnIfMissing('rewards', 'overlay_position', "TEXT DEFAULT 'inherit'");
  await addColumnIfMissing('rewards', 'is_mystery', 'INTEGER DEFAULT 0');
  await addColumnIfMissing('rewards', 'mystery_category', "TEXT DEFAULT 'All'");
  await addColumnIfMissing('rewards', 'tts_voice', "TEXT DEFAULT 'hi-IN-SwaraNeural'");
  await addColumnIfMissing('rewards', 'tts_emotion', "TEXT DEFAULT 'normal'");
  const auth = await createAuthStore({ run, get, client, addColumnIfMissing });
  await addColumnIfMissing('streamers', 'kick_linked_at', 'INTEGER');
  await addColumnIfMissing('streamers', 'kick_synced_at', 'INTEGER');
  await addColumnIfMissing('streamers', 'kick_scopes', "TEXT NOT NULL DEFAULT ''");
  await addColumnIfMissing('streamers', 'kick_reconnect', 'INTEGER NOT NULL DEFAULT 0');
  await addColumnIfMissing('streamers', 'kick_token_version', 'INTEGER NOT NULL DEFAULT 0');

  function streamerWithTokens(row) {
    if (!row) return row;
    return {
      ...row,
      access_token: vault.open(row.access_token, row.kick_user_id, 'access'),
      refresh_token: vault.open(row.refresh_token, row.kick_user_id, 'refresh'),
    };
  }
  const legacy = await all(`SELECT id, kick_user_id, access_token, refresh_token FROM streamers
    WHERE (access_token != '' AND access_token NOT LIKE 'v1:%') OR (refresh_token != '' AND refresh_token NOT LIKE 'v1:%')`);
  for (const row of legacy) {
    const seal = (value, kind) => value?.startsWith('v1:') ? value : vault.seal(value, row.kick_user_id, kind);
    await run(`UPDATE streamers SET access_token = ?, refresh_token = ?, kick_linked_at = COALESCE(kick_linked_at, created_at)
      WHERE id = ? AND access_token IS ? AND refresh_token IS ?`,
    [seal(row.access_token, 'access'), seal(row.refresh_token, 'refresh'), row.id, row.access_token, row.refresh_token]);
  }
  const localClientSecret = await get("SELECT value FROM settings WHERE key = 'kickClientSecret'");
  if (localClientSecret?.value && !localClientSecret.value.startsWith('v1:')) {
    await run("UPDATE settings SET value = ? WHERE key = 'kickClientSecret' AND value = ?",
      [vault.seal(localClientSecret.value, 'kick-app', 'client-secret'), localClientSecret.value]);
  }

  // Seed built-in sound files & rows
  const builtins = ensureBuiltinSounds(audioDir);
  const now = Date.now();
  for (const b of builtins) {
    await run(
      `INSERT OR IGNORE INTO sounds (
        id, streamer_id, title, category, tags, audio_url, image_url,
        mime_type, duration_ms, volume, is_public, is_builtin, play_count, created_at
      ) VALUES (?, NULL, ?, ?, ?, ?, '', ?, ?, 1.0, 1, 1, 0, ?)`,
      [b.id, b.title, b.category, b.tags, `/media/builtin/${b.filename}`, b.mime_type, b.duration_ms, now]
    );
  }

  async function seedStarterRewardsForStreamer(streamerId, useFixedDemoIds = false) {
    const seedNow = Date.now();
    const seedRewards = [
      {
        id: useFixedDemoIds ? 'reward-demo-airhorn' : 'rew-' + crypto.randomUUID(),
        title: 'MLG Airhorn Hype!',
        cost: 100,
        description: 'Blast the hype airhorn live on stream!',
        color: '#53FC18',
        soundId: 'builtin-airhorn',
        cmd: '!airhorn',
        tts: 0,
        input: 0,
      },
      {
        id: useFixedDemoIds ? 'reward-demo-boom' : 'rew-' + crypto.randomUUID(),
        title: 'Vine Boom Reaction',
        cost: 250,
        description: 'Dramatic bass boom for sus moments.',
        color: '#FF4757',
        soundId: 'builtin-vine-boom',
        cmd: '!boom',
        tts: 0,
        input: 0,
      },
    ];
    for (const r of seedRewards) {
      await run(
        `INSERT OR IGNORE INTO rewards (
          id, streamer_id, kick_reward_id, title, cost, description,
          background_color, sound_id, chat_command, tts_enabled,
          is_user_input_required, is_enabled, cooldown_sec, max_duration_sec, created_at
        ) VALUES (?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, 1, 5, 15, ?)`,
        [r.id, streamerId, r.title, r.cost, r.description, r.color, r.soundId, r.cmd, r.tts, r.input, seedNow]
      );
    }
  }

  // Ensure a default local demo streamer exists for unauthenticated local startup
  const demoStreamer = await get("SELECT * FROM streamers WHERE is_demo = 1 AND (user_id IS NULL OR user_id = '') LIMIT 1");
  if (!demoStreamer) {
    const anyDemo = await get('SELECT * FROM streamers WHERE is_demo = 1 LIMIT 1');
    if (!anyDemo) {
      const demoId = 'streamer-local-demo';
      const overlayKey = crypto.randomBytes(16).toString('hex');
      await run(
        `INSERT INTO streamers (
          id, user_id, kick_user_id, username, slug, avatar_url, overlay_key, is_demo, created_at
        ) VALUES (?, '', NULL, ?, ?, '', ?, 1, ?)`,
        [demoId, 'LocalStreamer', 'local-streamer', overlayKey, now]
      );
      await seedStarterRewardsForStreamer(demoId, true);
    }
  }

  const delegates = await createDelegateStore({client,run,get,all});
  return {
    delegates,
    async getKickClientSecret() {
      const row = await get("SELECT value FROM settings WHERE key = 'kickClientSecret'");
      return vault.open(row?.value, 'kick-app', 'client-secret');
    },
    async setKickClientSecret(value) {
      await this.setSetting('kickClientSecret', vault.seal(value, 'kick-app', 'client-secret'));
    },
    raw: client,
    isCloud: Boolean(resolvedUrl),
    async close() {
      client.close();
    },
    async getSetting(key, fallback = '') {
      const row = await get('SELECT value FROM settings WHERE key = ?', [key]);
      return row ? row.value : fallback;
    },
    async setSetting(key, value) {
      await run(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [key, String(value ?? '')]
      );
    },
    async listBotTimerSettings() {
      return all("SELECT key, value FROM settings WHERE key LIKE 'bot-timers:v1:%'");
    },
    async swapSetting(key, before, after) {
      const result = before === null
        ? await run('INSERT OR IGNORE INTO settings (key,value) VALUES (?,?)', [key,after])
        : await run('UPDATE settings SET value = ? WHERE key = ? AND value = ?', [after,key,before]);
      return result.rowsAffected === 1;
    },
    async getAllSettings() {
      const rows = await all('SELECT key, value FROM settings');
      const out = {};
      for (const r of rows) out[r.key] = r.value;
      return out;
    },
    async countUsers() {
      const row = await get('SELECT COUNT(*) AS cnt FROM users');
      return Number(row?.cnt || 0);
    },
    async getUserByEmail(email) {
      return get('SELECT * FROM users WHERE email = ? COLLATE NOCASE', [String(email || '').trim()]);
    },
    async getUserById(id) {
      return get('SELECT * FROM users WHERE id = ?', [id]);
    },
    clipSlot: userId => assignedClipSlot(all,run,userId,process.env.OWNER_EMAIL),
    async getFirstUser() {
      return get('SELECT * FROM users ORDER BY created_at ASC LIMIT 1');
    },
    auth,
    async createUser({ email, displayName, password, googleSubject = '', emailVerified = false }) {
      const cleanEmail = normalizeEmail(email);
      if (!cleanEmail) throw Object.assign(new Error('Please enter a valid email address.'), { status: 400 });
      const error = googleSubject ? '' : passwordError(password);
      if (error) throw Object.assign(new Error(error), { status: 400 });

      const userId = 'usr-' + crypto.randomUUID();
      const studioId = 'studio-' + userId;
      const name = String(displayName || cleanEmail.split('@')[0]).trim().slice(0, 40) || 'Creator';
      const safeSlug = await ensureUniqueSlug(get, name + '-' + userId.slice(4, 17));
      const now = Date.now();
      const entries = [
        { sql: 'INSERT INTO users (id, email, display_name, password_hash, invite_code, active_streamer_id, created_at, updated_at, email_verified_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          args: [userId, cleanEmail, name, googleSubject ? '' : await hashPassword(password), 'retired:' + userId, studioId, now, now, emailVerified ? now : null] },
        { sql: "INSERT INTO streamers (id, user_id, username, slug, avatar_url, overlay_key, is_demo, created_at) VALUES (?, ?, ?, ?, '', ?, 1, ?)",
          args: [studioId, userId, name + ' Studio', safeSlug, randomToken(), now] },
      ];
      if (googleSubject) {
        entries.push({ sql: "INSERT INTO external_identities VALUES ('google', ?, ?, ?, ?)", args: [googleSubject, userId, cleanEmail, now] });
      }
      try {
        await client.batch(entries, 'write');
      } catch (err) {
        if (await this.getUserByEmail(cleanEmail)) {
          throw Object.assign(new Error('An account with this email already exists.'), { status: 409 });
        }
        throw err;
      }
      await seedStarterRewardsForStreamer(studioId, false);
      return this.getUserById(userId);
    },
    async verifyUserCredentials(email, password) {
      const user = await this.getUserByEmail(email);
      if (!(await verifyPassword(password, user?.password_hash))) return null;
      if (!user.password_hash.startsWith('$argon2id$')) {
        const upgraded = await hashPassword(password);
        const result = await run('UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ? AND auth_version = ?',
          [upgraded, user.id, user.password_hash, user.auth_version]);
        if (!result.rowsAffected) return null;
      }
      return user;
    },
    async createUserSession(userId, authVersion) {
      const id = randomToken();
      const now = Date.now();
      const result = await run(
        'INSERT INTO user_sessions SELECT ?, id, ?, ? FROM users WHERE id = ? AND email_verified_at IS NOT NULL AND auth_version = ?',
        [digestToken(id), now, now + 7 * 86400000, userId, authVersion]);
      return result.rowsAffected ? id : '';
    },
    async getUserSession(sessionId) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(sessionId || '')) return null;
      const user = await get(
        'SELECT u.id, u.email, u.display_name, u.active_streamer_id, u.created_at, u.auth_version FROM user_sessions s JOIN users u ON s.user_id = u.id WHERE s.id = ? AND s.expires_at > ? AND u.email_verified_at IS NOT NULL',
        [digestToken(sessionId), Date.now()]);
      return user ? { user } : null;
    },
    async deleteUserSession(sessionId) {
      if (sessionId) await run('DELETE FROM user_sessions WHERE id = ?', [digestToken(sessionId)]);
    },
    async setUserActiveStreamer(userId, streamerId) {
      const owned = await get('SELECT id FROM streamers WHERE id = ? AND user_id = ?', [streamerId, userId]);
      if (!owned) return false;
      await run('UPDATE users SET active_streamer_id = ? WHERE id = ?', [streamerId, userId]);
      return true;
    },
    async listPairedObsChannels() {
      return all(`SELECT s.id,s.username,substr(p.key,-2) AS slot
        FROM settings p JOIN streamers s ON s.user_id=p.value
        WHERE p.key IN ('clipPC01','clipPC02') AND s.is_demo=0 AND s.kick_user_id IS NOT NULL
        ORDER BY p.key,s.created_at`);
    },
    async listStreamersForUser(userId) {
      return (await all('SELECT * FROM streamers WHERE user_id = ? ORDER BY is_demo ASC, created_at ASC', [userId])).map(streamerWithTokens);
    },
    async ensureUserStudio(user) {
      const studioId = 'studio-' + user.id;
      const slug = await ensureUniqueSlug(get, user.display_name + '-' + user.id.slice(4, 17));
      await client.batch([
        { sql: "INSERT OR IGNORE INTO streamers (id, user_id, username, slug, overlay_key, is_demo, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)",
          args: [studioId, user.id, user.display_name + ' Studio', slug, randomToken(), Date.now()] },
        { sql: 'UPDATE users SET active_streamer_id = ? WHERE id = ? AND NOT EXISTS (SELECT 1 FROM streamers WHERE id = users.active_streamer_id AND user_id = users.id)',
          args: [studioId, user.id] },
      ], 'write');
      await seedStarterRewardsForStreamer(studioId, false);
      return this.getStreamerByIdForUser(studioId, user.id);
    },
    async getStreamerByIdForUser(id, userId) {
      return streamerWithTokens(await get('SELECT * FROM streamers WHERE id = ? AND user_id = ?', [id, userId]));
    },
    async getDemoStreamer() {
      return get("SELECT * FROM streamers WHERE is_demo = 1 AND (user_id IS NULL OR user_id = '') LIMIT 1");
    },
    async getStreamerById(id) {
      return streamerWithTokens(await get('SELECT * FROM streamers WHERE id = ?', [id]));
    },
    async getStreamerByKickId(kickUserId) {
      return streamerWithTokens(await get('SELECT * FROM streamers WHERE kick_user_id = ?', [String(kickUserId)]));
    },
    async getStreamerBySlug(slug) {
      return streamerWithTokens(await get('SELECT * FROM streamers WHERE LOWER(slug) = LOWER(?)', [slug]));
    },
    async getStreamerByOverlayKey(overlayKey) {
      return streamerWithTokens(await get('SELECT * FROM streamers WHERE overlay_key = ?', [overlayKey]));
    },
    async happyHours() {
      return all("SELECT id, happy_hour FROM streamers WHERE happy_hour != ''");
    },
    async saveClaimNotice(id, noticeId) {
      await run('UPDATE streamers SET claim_notice_id = ? WHERE id = ?', [noticeId, id]);
    },
    async saveClaimMessages(id, messages) {
      await run('UPDATE streamers SET claim_messages = ? WHERE id = ?', [JSON.stringify(messages), id]);
    },
    async swapClaimPause(id, before, after) {
      const result = await run('UPDATE streamers SET claim_pause = ? WHERE id = ? AND claim_pause = ?', [after, id, before]);
      return result.rowsAffected === 1;
    },
    async swapHour(id, before, after) {
      const result = await run('UPDATE streamers SET happy_hour = ? WHERE id = ? AND happy_hour = ?', [after, id, before]);
      return result.rowsAffected === 1;
    },
    async listConnectedStreamers() {
      return (await all("SELECT * FROM streamers WHERE is_demo = 0 AND access_token != '' AND kick_reconnect = 0")).map(streamerWithTokens);
    },
    async upsertKickStreamer({ kickUserId, username, slug, avatarUrl, accessToken, refreshToken, expiresIn, scopes = '', userId = '', sessionId = '' }) {
      const now = Date.now();
      const expiresAt = now + Number(expiresIn || 3600) * 1000;
      const access = vault.seal(accessToken, kickUserId, 'access');
      const refresh = vault.seal(refreshToken, kickUserId, 'refresh');
      const safeSlug = await ensureUniqueSlug(get, slug || username);
      const sessionGuard = `EXISTS (SELECT 1 FROM user_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = ? AND s.user_id = ? AND s.expires_at > ? AND u.email_verified_at IS NOT NULL)`;
      const guardArgs = [digestToken(sessionId), userId, now];
      if (userId) {
        // Promote the first starter studio in place so its sounds, rewards and OBS URL survive linking.
        const promoted = await get(`
          UPDATE streamers SET kick_user_id = ?, username = ?, avatar_url = ?, access_token = ?, refresh_token = ?,
            token_expires_at = ?, kick_linked_at = ?, kick_scopes = ?, is_demo = 0, kick_token_version = kick_token_version + 1
          WHERE id = ? AND user_id = ? AND kick_user_id IS NULL AND is_demo = 1
            AND NOT EXISTS (SELECT 1 FROM streamers WHERE kick_user_id = ? OR (user_id = ? AND kick_user_id IS NOT NULL))
            AND ${sessionGuard}
          RETURNING *`,
        [String(kickUserId), username, avatarUrl || '', access, refresh, expiresAt, now, scopes,
          'studio-' + userId, userId, String(kickUserId), userId, ...guardArgs]);
        if (promoted) return streamerWithTokens(promoted);
      }
      const row = await get(`
        INSERT INTO streamers (id, user_id, kick_user_id, username, slug, avatar_url, access_token,
          refresh_token, token_expires_at, overlay_key, is_demo, created_at, kick_linked_at, kick_scopes)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ? WHERE ? = '' OR ${sessionGuard}
        ON CONFLICT(kick_user_id) DO UPDATE SET
          user_id = excluded.user_id, username = excluded.username, avatar_url = excluded.avatar_url,
          access_token = excluded.access_token, refresh_token = excluded.refresh_token,
          token_expires_at = excluded.token_expires_at, kick_scopes = excluded.kick_scopes,
          kick_linked_at = COALESCE(streamers.kick_linked_at, excluded.kick_linked_at), kick_reconnect = 0,
          kick_token_version = streamers.kick_token_version + 1
        WHERE COALESCE(streamers.user_id, '') IN ('', excluded.user_id)
        RETURNING *`,
      ['kick-' + crypto.randomUUID(), userId, String(kickUserId), username, safeSlug, avatarUrl || '',
        access, refresh, expiresAt, randomToken(), now, now, scopes, userId, ...guardArgs]);
      return streamerWithTokens(row);
    },
    async updateStreamerTokens(streamer, { accessToken, refreshToken, expiresIn, scopes }) {
      const next = await get(`
        UPDATE streamers SET access_token = ?, refresh_token = ?, token_expires_at = ?, kick_scopes = COALESCE(?, kick_scopes),
          kick_token_version = kick_token_version + 1, kick_reconnect = 0
        WHERE id = ? AND kick_token_version = ? AND access_token != '' RETURNING access_token`,
      [vault.seal(accessToken, streamer.kick_user_id, 'access'), vault.seal(refreshToken || streamer.refresh_token, streamer.kick_user_id, 'refresh'),
        Date.now() + Number(expiresIn || 3600) * 1000, scopes ?? null, streamer.id, streamer.kick_token_version]);
      return next ? accessToken : null;
    },
    async flagKickReconnect(streamer) {
      await run('UPDATE streamers SET kick_reconnect = 1 WHERE id = ? AND kick_token_version = ?', [streamer.id, streamer.kick_token_version]);
    },
    async markKickSynced(streamerId) {
      await run("UPDATE streamers SET kick_synced_at = ? WHERE id = ? AND access_token != ''", [Date.now(), streamerId]);
    },
    async disconnectKick(streamer, userId) {
      const [result] = await client.batch([
        {sql: `UPDATE streamers SET access_token = '', refresh_token = '', token_expires_at = 0, kick_scopes = '',
          kick_reconnect = 0, kick_token_version = kick_token_version + 1
        WHERE id = ? AND user_id = ? AND kick_token_version = ?`,args:[streamer.id,userId,streamer.kick_token_version]},
        {sql:"DELETE FROM channel_delegates WHERE streamer_id=? AND owner_id=? AND EXISTS(SELECT 1 FROM streamers WHERE id=? AND user_id=? AND access_token='')",args:[streamer.id,userId,streamer.id,userId]},
      ],'write');
      return result.rowsAffected === 1;
    },
    async setBotChatPreference(viewerId, username, optout) {
      if(optout) await run('INSERT INTO bot_chat_optouts(viewer_id,username) VALUES(?,?) ON CONFLICT(viewer_id) DO UPDATE SET username=excluded.username',[String(viewerId),username.toLowerCase()]);
      else await run('DELETE FROM bot_chat_optouts WHERE viewer_id=?',[String(viewerId)]);
    },
    async isBotChatOptedOut(viewerId, username) {
      return Boolean(await get('SELECT 1 FROM bot_chat_optouts WHERE viewer_id=? OR username=? LIMIT 1',[String(viewerId||''),String(username||'').toLowerCase()]));
    },
    async updateStreamerSettings(streamerId, patch) {
      const allowed = [
        'master_volume', 'global_cooldown_sec', 'reward_viewer_cooldown_sec', 'reward_queue_limit', 'queue_mode', 'alert_style',
        'default_overlay_position', 'sound_overlay_size', 'gif_overlay_size', 'sound_overlay_opacity', 'gif_overlay_opacity', 'hijack_overlay_opacity', 'cinematic_overlay_opacity', 'fun_overlay_opacity', 'auto_accept_redemptions', 'chat_commands_enabled',
        'combo_enabled', 'combo_window_sec',
      ];
      const sets = [];
      const vals = [];
      for (const key of allowed) {
        if (patch[key] !== undefined) {
          sets.push(`${key} = ?`);
          vals.push(patch[key]);
        }
      }
      if (!sets.length) return this.getStreamerById(streamerId);
      vals.push(streamerId);
      await run(`UPDATE streamers SET ${sets.join(', ')} WHERE id = ?`, vals);
      return this.getStreamerById(streamerId);
    },
    async rotateOverlayKey(streamerId) {
      const newKey = crypto.randomBytes(16).toString('hex');
      await run('UPDATE streamers SET overlay_key = ? WHERE id = ?', [newKey, streamerId]);
      return newKey;
    },
    async listSoundsForStreamer(streamerId, { q = '', category = '', scope = 'all', userId = '' } = {}) {
      let sql = 'SELECT s.*, st.username AS owner_username, st.user_id AS owner_user_id FROM sounds s LEFT JOIN streamers st ON s.streamer_id = st.id WHERE 1=1';
      const params = [];
      if (scope === 'mine') {
        if (userId) {
          sql += ' AND (s.streamer_id = ? OR st.user_id = ?)';
          params.push(streamerId, userId);
        } else {
          sql += ' AND s.streamer_id = ?';
          params.push(streamerId);
        }
      } else if (scope === 'community') {
        sql += ' AND (s.is_public = 1 OR s.is_builtin = 1)';
      } else {
        if (userId) {
          sql += ' AND (s.streamer_id = ? OR st.user_id = ? OR s.is_public = 1 OR s.is_builtin = 1)';
          params.push(streamerId, userId);
        } else {
          sql += ' AND (s.streamer_id = ? OR s.is_public = 1 OR s.is_builtin = 1)';
          params.push(streamerId);
        }
      }
      if (category && category !== 'All') {
        sql += ' AND LOWER(s.category) = LOWER(?)';
        params.push(category);
      }
      if (q) {
        sql += ' AND (LOWER(s.title) LIKE LOWER(?) OR LOWER(s.tags) LIKE LOWER(?))';
        params.push(`%${q}%`, `%${q}%`);
      }
      sql += ' ORDER BY s.is_builtin ASC, s.created_at DESC';
      return all(sql, params);
    },
    async getSoundById(id) {
      return get('SELECT * FROM sounds WHERE id = ?', [id]);
    },
    async canUseSound(id, streamerId, userId = '') {
      return Boolean(await get(`SELECT 1 FROM sounds s LEFT JOIN streamers st ON st.id = s.streamer_id
        WHERE s.id = ? AND (s.is_builtin = 1 OR s.is_public = 1 OR s.streamer_id = ? OR (? != '' AND st.user_id = ?))`,
      [id, streamerId, userId, userId]));
    },
    async listPublicBoardSounds(streamerId) {
      return all(`SELECT id, streamer_id, title, audio_url, image_url FROM sounds
        WHERE (is_public = 1 OR is_builtin = 1)
          AND (streamer_id = ? OR id IN (SELECT sound_id FROM rewards WHERE streamer_id = ?))`, [streamerId, streamerId]);
    },
    async createSound(sound) {
      const id = sound.id || 'snd-' + crypto.randomUUID();
      const createdAt = Date.now();
      const row = {
        id,
        streamer_id: sound.streamer_id,
        title: sound.title,
        category: sound.category || 'Custom',
        tags: sound.tags || '',
        audio_url: sound.audio_url,
        image_url: sound.image_url || '',
        mime_type: sound.mime_type || 'audio/mpeg',
        duration_ms: Number(sound.duration_ms || 3000),
        volume: Number(sound.volume ?? 1.0),
        is_public: sound.is_public ? 1 : 0,
        is_builtin: 0,
        play_count: 0,
        created_at: createdAt,
      };
      await run(
        `INSERT INTO sounds (
          id, streamer_id, title, category, tags, audio_url, image_url,
          mime_type, duration_ms, volume, is_public, is_builtin, play_count, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`,
        [
          row.id,
          row.streamer_id,
          row.title,
          row.category,
          row.tags,
          row.audio_url,
          row.image_url,
          row.mime_type,
          row.duration_ms,
          row.volume,
          row.is_public,
          row.created_at,
        ]
      );
      return row;
    },
    async updateSound(id, streamerId, patch, allowLocal = false, userId = '') {
      const existing = await this.getSoundById(id);
      if (!existing) return null;
      if (userId) {
        const owner = existing.streamer_id ? await this.getStreamerById(existing.streamer_id) : null;
        if (existing.streamer_id !== streamerId && owner?.user_id !== userId) return null;
      } else if (!allowLocal && existing.streamer_id !== streamerId) {
        return null;
      }
      const allowed = ['title', 'category', 'tags', 'volume', 'is_public', 'image_url', 'duration_ms'];
      const sets = [];
      const vals = [];
      for (const k of allowed) {
        if (patch[k] !== undefined) {
          sets.push(`${k} = ?`);
          vals.push(k === 'is_public' ? (patch[k] ? 1 : 0) : patch[k]);
        }
      }
      if (!sets.length) return existing;
      vals.push(id);
      await run(`UPDATE sounds SET ${sets.join(', ')} WHERE id = ?`, vals);
      return this.getSoundById(id);
    },
    async deleteSound(id, streamerId, allowAnyUploaded = false, userId = '', prepareCleanup = () => []) {
      const existing = await this.getSoundById(id);
      if (!existing || existing.is_builtin) return false;
      if (userId) {
        const owner = existing.streamer_id ? await this.getStreamerById(existing.streamer_id) : null;
        if (existing.streamer_id !== streamerId && owner?.user_id !== userId) return false;
      } else if (!allowAnyUploaded && existing.streamer_id !== streamerId) {
        return false;
      }
      const jobs = prepareCleanup(existing);
      const ops = jobs.map(job => ({
        sql: 'INSERT INTO media_cleanup(id,streamer_id,object_key,storage_id,due) SELECT ?,?,?,?,? FROM sounds WHERE id=? AND audio_url=? AND COALESCE(image_url,\'\')=?',
        args: [job.id,streamerId,job.object_key,job.storage_id,Date.now()+60000,id,existing.audio_url,existing.image_url || '']
      }));
      ops.push({sql:"DELETE FROM sounds WHERE id=? AND audio_url=? AND COALESCE(image_url,'')=?",args:[id,existing.audio_url,existing.image_url||'']});
      const results=await client.batch(ops,'write');
      return results.at(-1).rowsAffected ? {...existing,jobs} : false;
    },
    async countSoundsByAudioUrl(audioUrl) {
      if (!audioUrl) return 0;
      const row = await get('SELECT COUNT(*) AS cnt FROM sounds WHERE audio_url = ?', [audioUrl]);
      return Number(row?.cnt || 0);
    },
    async incrementSoundPlay(id) {
      if (id) await run('UPDATE sounds SET play_count = play_count + 1 WHERE id = ?', [id]);
    },
    async listRewards(streamerId) {
      return all(
        `SELECT r.*, s.title AS sound_title, s.audio_url AS sound_audio_url,
                s.volume AS sound_volume, s.image_url AS sound_image_url, s.duration_ms AS sound_duration_ms
         FROM rewards r
         LEFT JOIN sounds s ON r.sound_id = s.id
         WHERE r.streamer_id = ?
         ORDER BY r.cost ASC, r.created_at DESC`,
        [streamerId]
      );
    },
    async getRewardById(id) {
      return get(
        `SELECT r.*, s.title AS sound_title, s.audio_url AS sound_audio_url,
                s.volume AS sound_volume, s.image_url AS sound_image_url, s.duration_ms AS sound_duration_ms
         FROM rewards r
         LEFT JOIN sounds s ON r.sound_id = s.id
         WHERE r.id = ?`,
        [id]
      );
    },
    async findRewardByKickId(streamerId, kickRewardId) {
      if (!kickRewardId) return null;
      return get(
        `SELECT r.*, s.title AS sound_title, s.audio_url AS sound_audio_url,
                s.volume AS sound_volume, s.image_url AS sound_image_url, s.duration_ms AS sound_duration_ms
         FROM rewards r
         LEFT JOIN sounds s ON r.sound_id = s.id
         WHERE r.streamer_id = ? AND r.kick_reward_id = ?`,
        [streamerId, String(kickRewardId)]
      );
    },
    async findRewardByTitle(streamerId, title) {
      return get(
        `SELECT r.*, s.title AS sound_title, s.audio_url AS sound_audio_url,
                s.volume AS sound_volume, s.image_url AS sound_image_url, s.duration_ms AS sound_duration_ms
         FROM rewards r
         LEFT JOIN sounds s ON r.sound_id = s.id
         WHERE r.streamer_id = ? AND LOWER(r.title) = LOWER(?)`,
        [streamerId, title]
      );
    },
    async findRewardByChatCommand(streamerId, command) {
      if (!command) return null;
      return get(
        `SELECT r.*, s.title AS sound_title, s.audio_url AS sound_audio_url,
                s.volume AS sound_volume, s.image_url AS sound_image_url, s.duration_ms AS sound_duration_ms
         FROM rewards r
         LEFT JOIN sounds s ON r.sound_id = s.id
         WHERE r.streamer_id = ? AND r.is_enabled = 1 AND LOWER(r.chat_command) = LOWER(?)`,
        [streamerId, command]
      );
    },
    async createReward(reward) {
      const id = reward.id || 'rew-' + crypto.randomUUID();
      await run(
        `INSERT INTO rewards (
          id, streamer_id, kick_reward_id, title, cost, description,
          background_color, sound_id, chat_command, tts_enabled, tts_template,
          tts_voice, tts_emotion,
          is_user_input_required, is_enabled, cooldown_sec, user_cooldown_sec, max_duration_sec,
          alert_style, overlay_position, image_url, is_mystery, mystery_category, created_at, fx_volume, bass_db, pitch_st
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          reward.streamer_id,
          reward.kick_reward_id || '',
          reward.title,
          Math.max(1, Number(reward.cost || 100)),
          reward.description || '',
          reward.background_color || '#53FC18',
          reward.sound_id || null,
          reward.chat_command || '',
          reward.tts_enabled ? 1 : 0,
          reward.tts_template || '{input}',
          reward.tts_voice || 'hi-IN-SwaraNeural',
          reward.tts_emotion || 'normal',
          reward.is_user_input_required ? 1 : 0,
          reward.is_enabled === undefined ? 1 : (reward.is_enabled ? 1 : 0),
          0,
          0,
          Math.max(1, Number(reward.max_duration_sec ?? 15)),
          reward.alert_style || 'inherit',
          reward.overlay_position || 'inherit',
          reward.image_url || '',
          reward.is_mystery ? 1 : 0,
          reward.mystery_category || 'All',
          Date.now(), reward.fx_volume ?? null, reward.bass_db ?? 0, reward.pitch_st ?? 0,
        ]
      );
      return this.getRewardById(id);
    },
    async updateReward(id, streamerId, patch) {
      const existing = await this.getRewardById(id);
      if (!existing || existing.streamer_id !== streamerId) return null;
      const allowed = [
        'kick_reward_id', 'title', 'cost', 'description', 'background_color',
        'sound_id', 'chat_command', 'tts_enabled', 'tts_template',
        'tts_voice', 'tts_emotion',
        'is_user_input_required', 'is_enabled', 'max_duration_sec',
        'fx_volume', 'bass_db', 'pitch_st',
        'alert_style', 'overlay_position', 'image_url', 'is_mystery', 'mystery_category',
      ];
      const sets = [];
      const vals = [];
      for (const k of allowed) {
        if (patch[k] !== undefined) {
          sets.push(`${k} = ?`);
          if (['tts_enabled', 'is_user_input_required', 'is_enabled', 'is_mystery'].includes(k)) {
            vals.push(patch[k] ? 1 : 0);
          } else {
            vals.push(patch[k]);
          }
        }
      }
      if (!sets.length) return existing;
      vals.push(id);
      await run(`UPDATE rewards SET ${sets.join(', ')} WHERE id = ?`, vals);
      return this.getRewardById(id);
    },
    async deleteReward(id, streamerId) {
      const existing = await this.getRewardById(id);
      if (!existing || existing.streamer_id !== streamerId) return null;
      await run('DELETE FROM rewards WHERE id = ?', [id]);
      return existing;
    },
    async hasProcessedKickRedemption(kickRedemptionId) {
      if (!kickRedemptionId) return false;
      const row = await get('SELECT id FROM redemptions WHERE kick_redemption_id = ? LIMIT 1', [String(kickRedemptionId)]);
      return Boolean(row);
    },
    async recordRedemption(entry) {
      const id = entry.id || 'red-' + crypto.randomUUID();
      const createdAt = Number(entry.created_at || Date.now());
      const row = {
        id,
        streamer_id: entry.streamer_id,
        kick_redemption_id: entry.kick_redemption_id || '',
        reward_id: entry.reward_id || null,
        reward_title: entry.reward_title || 'Sound Alert',
        sound_id: entry.sound_id || null,
        sound_title: entry.sound_title || '',
        redeemer_username: entry.redeemer_username || 'Viewer',
        user_input: entry.user_input || '',
        cost: Number(entry.cost || 0),
        status: entry.status || 'accepted',
        source: entry.source || 'dashboard_test',
        created_at: createdAt,
      };
      await run(
        `INSERT INTO redemptions (
          id, streamer_id, kick_redemption_id, reward_id, reward_title,
          sound_id, sound_title, redeemer_username, user_input, cost,
          status, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.id,
          row.streamer_id,
          row.kick_redemption_id,
          row.reward_id,
          row.reward_title,
          row.sound_id,
          row.sound_title,
          row.redeemer_username,
          row.user_input,
          row.cost,
          row.status,
          row.source,
          row.created_at,
        ]
      );
      return row;
    },
    async updateRedemptionStatus(id, streamerId, status) {
      await run('UPDATE redemptions SET status = ? WHERE id = ? AND streamer_id = ?', [status, id, streamerId]);
      return get('SELECT * FROM redemptions WHERE id = ?', [id]);
    },
    async listRedemptions(streamerId, limit = 50) {
      return all(
        'SELECT * FROM redemptions WHERE streamer_id = ? ORDER BY created_at DESC LIMIT ?',
        [streamerId, limit]
      );
    },
  };
}

async function ensureUniqueSlug(get, baseSlug) {
  const cleaned = String(baseSlug || 'streamer')
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'streamer';
  let candidate = cleaned;
  let n = 1;
  while (await get('SELECT id FROM streamers WHERE LOWER(slug) = LOWER(?)', [candidate])) {
    n += 1;
    candidate = `${cleaned}-${n}`;
  }
  return candidate;
}

export async function assignedClipSlot(all,run,userId,ownerEmail) {
if (!userId) return null;
      const read = () => all("SELECT key,value FROM settings WHERE key IN ('clipPC01','clipPC02')");
      let slots = await read();
      if (slots.length < 2) {
        const email = String(ownerEmail || '').trim().toLowerCase();
        for (const key of ['clipPC01','clipPC02']) {
          if (slots.some(row=>row.key===key)) continue;
          await run(`INSERT OR IGNORE INTO settings(key,value)
            SELECT ?,u.id FROM users u WHERE
            (LOWER(u.email)=? OR EXISTS (
              SELECT 1 FROM streamers s WHERE s.user_id=u.id AND s.is_demo=0
              AND s.kick_user_id IS NOT NULL AND s.access_token!='' AND s.kick_reconnect=0))
            AND NOT EXISTS (SELECT 1 FROM settings WHERE key IN ('clipPC01','clipPC02') AND value=u.id)
            ORDER BY (LOWER(u.email)=?) DESC,u.created_at ASC,u.id ASC LIMIT 1`, [key,email,email]);
        }
        slots = await read();
      }
      return slots.find(row=>row.value===String(userId))?.key.slice(-2) || null;
    }
