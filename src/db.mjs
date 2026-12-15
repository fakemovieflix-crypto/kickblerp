import { createClient } from '@libsql/client';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureBuiltinSounds } from './synth.mjs';

function toPlainRow(columns, row) {
  if (!row) return undefined;
  const obj = {};
  for (const col of columns) {
    const val = row[col];
    obj[col] = typeof val === 'bigint' ? Number(val) : val;
  }
  return obj;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPasswordHash(password, storedHash) {
  const parts = String(storedHash || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  if (!salt || !hex) return false;
  const actual = crypto.scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export async function createDatabase({ dataDir, audioDir, uploadsDir, tursoUrl, tursoAuthToken }) {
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
      tts_voice TEXT DEFAULT '',
      tts_rate REAL DEFAULT 1.0,
      auto_accept_redemptions INTEGER DEFAULT 1,
      chat_commands_enabled INTEGER DEFAULT 1,
      combo_enabled INTEGER DEFAULT 1,
      combo_window_sec INTEGER DEFAULT 20,
      is_demo INTEGER DEFAULT 0,
      created_at INTEGER NOT NULL
    );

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
      max_duration_sec INTEGER DEFAULT 15,
      alert_style TEXT DEFAULT 'inherit',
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

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      streamer_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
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
      await run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };
  await addColumnIfMissing('streamers', 'user_id', "TEXT DEFAULT ''");
  await run('CREATE INDEX IF NOT EXISTS idx_streamers_user ON streamers(user_id);');
  await addColumnIfMissing('streamers', 'combo_enabled', 'INTEGER DEFAULT 1');
  await addColumnIfMissing('streamers', 'combo_window_sec', 'INTEGER DEFAULT 20');
  await addColumnIfMissing('rewards', 'is_mystery', 'INTEGER DEFAULT 0');
  await addColumnIfMissing('rewards', 'mystery_category', "TEXT DEFAULT 'All'");
  await addColumnIfMissing('rewards', 'tts_voice', "TEXT DEFAULT 'hi-IN-SwaraNeural'");
  await addColumnIfMissing('rewards', 'tts_emotion', "TEXT DEFAULT 'normal'");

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
      {
        id: useFixedDemoIds ? 'reward-demo-tts' : 'rew-' + crypto.randomUUID(),
        title: 'Ping + TTS Message',
        cost: 500,
        description: 'Play a clean ping and read your message out loud with TTS!',
        color: '#00D2FF',
        soundId: 'builtin-ping',
        cmd: '!tts',
        tts: 1,
        input: 1,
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

  return {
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
      return get('SELECT * FROM users WHERE LOWER(email) = LOWER(?)', [String(email || '').trim()]);
    },
    async getUserById(id) {
      return get('SELECT * FROM users WHERE id = ?', [id]);
    },
    async getFirstUser() {
      return get('SELECT * FROM users ORDER BY created_at ASC LIMIT 1');
    },
    async getUserByInviteCode(inviteCode) {
      if (!inviteCode) return null;
      return get('SELECT * FROM users WHERE invite_code = ?', [inviteCode]);
    },
    async createUser({ email, displayName, password }) {
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new Error('Please enter a valid email address.');
      }
      const cleanPass = String(password || '');
      if (cleanPass.length < 6) {
        throw new Error('Password must be at least 6 characters.');
      }
      const existing = await this.getUserByEmail(cleanEmail);
      if (existing) {
        const err = new Error('An account with this email already exists.');
        err.status = 409;
        throw err;
      }

      const existingUserCount = await this.countUsers();
      const userId = 'usr-' + crypto.randomUUID();
      const cleanName = String(displayName || cleanEmail.split('@')[0] || 'Creator').trim().slice(0, 40) || 'Creator';
      const inviteCode = crypto.randomBytes(12).toString('hex');
      const nowMs = Date.now();
      await run(
        `INSERT INTO users (id, email, display_name, password_hash, invite_code, active_streamer_id, created_at)
         VALUES (?, ?, ?, ?, ?, '', ?)`,
        [userId, cleanEmail, cleanName, hashPassword(cleanPass), inviteCode, nowMs]
      );

      let activeStreamerId = '';
      if (existingUserCount === 0) {
        const unowned = await all(
          "SELECT * FROM streamers WHERE user_id IS NULL OR user_id = '' ORDER BY is_demo ASC, created_at ASC"
        );
        if (unowned.length > 0) {
          await run("UPDATE streamers SET user_id = ? WHERE user_id IS NULL OR user_id = ''", [userId]);
          const connected = unowned.find((s) => !s.is_demo && s.access_token);
          activeStreamerId = (connected || unowned[0]).id;
        }
      }

      if (!activeStreamerId) {
        const studioId = 'studio-' + userId;
        const overlayKey = crypto.randomBytes(16).toString('hex');
        const safeSlug = await ensureUniqueSlug(get, `${cleanName}-studio`);
        await run(
          `INSERT INTO streamers (
            id, user_id, kick_user_id, username, slug, avatar_url, overlay_key, is_demo, created_at
          ) VALUES (?, ?, NULL, ?, ?, '', ?, 1, ?)`,
          [studioId, userId, `${cleanName} Studio`, safeSlug, overlayKey, nowMs]
        );
        await seedStarterRewardsForStreamer(studioId, false);
        activeStreamerId = studioId;
      }

      await run('UPDATE users SET active_streamer_id = ? WHERE id = ?', [activeStreamerId, userId]);
      return this.getUserById(userId);
    },
    async verifyUserCredentials(email, password) {
      const user = await this.getUserByEmail(email);
      if (!user) return null;
      if (!verifyPasswordHash(password, user.password_hash)) return null;
      return user;
    },
    async createUserSession(userId) {
      const id = crypto.randomBytes(24).toString('hex');
      const nowMs = Date.now();
      const expiresAt = nowMs + 30 * 24 * 60 * 60 * 1000;
      await run('INSERT INTO user_sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', [
        id, userId, nowMs, expiresAt,
      ]);
      return id;
    },
    async getUserSession(sessionId) {
      if (!sessionId) return null;
      const row = await get(
        `SELECT s.id AS sess_id, s.user_id, s.created_at AS sess_created_at, s.expires_at,
                u.email, u.display_name, u.invite_code, u.active_streamer_id, u.created_at AS user_created_at
         FROM user_sessions s
         JOIN users u ON s.user_id = u.id
         WHERE s.id = ? AND s.expires_at > ?`,
        [sessionId, Date.now()]
      );
      if (!row) return null;
      return {
        session: {
          id: row.sess_id,
          user_id: row.user_id,
          created_at: row.sess_created_at,
          expires_at: row.expires_at,
        },
        user: {
          id: row.user_id,
          email: row.email,
          display_name: row.display_name,
          invite_code: row.invite_code,
          active_streamer_id: row.active_streamer_id,
          created_at: row.user_created_at,
        },
      };
    },
    async deleteUserSession(sessionId) {
      if (sessionId) await run('DELETE FROM user_sessions WHERE id = ?', [sessionId]);
    },
    async setUserActiveStreamer(userId, streamerId) {
      const owned = await get('SELECT id FROM streamers WHERE id = ? AND user_id = ?', [streamerId, userId]);
      if (!owned) return false;
      await run('UPDATE users SET active_streamer_id = ? WHERE id = ?', [streamerId, userId]);
      return true;
    },
    async listStreamersForUser(userId) {
      return all('SELECT * FROM streamers WHERE user_id = ? ORDER BY is_demo ASC, created_at ASC', [userId]);
    },
    async getStreamerByIdForUser(id, userId) {
      return get('SELECT * FROM streamers WHERE id = ? AND user_id = ?', [id, userId]);
    },
    async getDemoStreamer() {
      return get("SELECT * FROM streamers WHERE is_demo = 1 AND (user_id IS NULL OR user_id = '') LIMIT 1");
    },
    async getStreamerById(id) {
      return get('SELECT * FROM streamers WHERE id = ?', [id]);
    },
    async getStreamerByKickId(kickUserId) {
      return get('SELECT * FROM streamers WHERE kick_user_id = ?', [String(kickUserId)]);
    },
    async getStreamerBySlug(slug) {
      return get('SELECT * FROM streamers WHERE LOWER(slug) = LOWER(?)', [slug]);
    },
    async getStreamerByOverlayKey(overlayKey) {
      return get('SELECT * FROM streamers WHERE overlay_key = ?', [overlayKey]);
    },
    async listConnectedStreamers() {
      return all("SELECT * FROM streamers WHERE is_demo = 0 AND access_token != ''");
    },
    async upsertKickStreamer({ kickUserId, username, slug, avatarUrl, accessToken, refreshToken, expiresIn, userId = '' }) {
      const nowMs = Date.now();
      const expiresAt = nowMs + (Number(expiresIn || 3600) * 1000);
      const existing = await get('SELECT * FROM streamers WHERE kick_user_id = ?', [String(kickUserId)]);
      if (existing) {
        await run(
          `UPDATE streamers
           SET username = ?, slug = ?, avatar_url = ?, access_token = ?,
               refresh_token = CASE WHEN ? != '' THEN ? ELSE refresh_token END,
               token_expires_at = ?, is_demo = 0,
               user_id = CASE WHEN ? != '' THEN ? ELSE user_id END
           WHERE id = ?`,
          [username, slug, avatarUrl || '', accessToken, refreshToken || '', refreshToken || '', expiresAt, userId || '', userId || '', existing.id]
        );
        return get('SELECT * FROM streamers WHERE id = ?', [existing.id]);
      }
      const id = 'kick-' + crypto.randomUUID();
      const overlayKey = crypto.randomBytes(16).toString('hex');
      const safeSlug = await ensureUniqueSlug(get, slug || username);
      await run(
        `INSERT INTO streamers (
          id, user_id, kick_user_id, username, slug, avatar_url, access_token,
          refresh_token, token_expires_at, overlay_key, is_demo, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        [id, userId || '', String(kickUserId), username, safeSlug, avatarUrl || '', accessToken, refreshToken || '', expiresAt, overlayKey, nowMs]
      );
      return get('SELECT * FROM streamers WHERE id = ?', [id]);
    },
    async updateStreamerTokens(streamerId, { accessToken, refreshToken, expiresIn }) {
      const expiresAt = Date.now() + (Number(expiresIn || 3600) * 1000);
      await run(
        `UPDATE streamers
         SET access_token = ?,
             refresh_token = CASE WHEN ? != '' THEN ? ELSE refresh_token END,
             token_expires_at = ?
         WHERE id = ?`,
        [accessToken, refreshToken || '', refreshToken || '', expiresAt, streamerId]
      );
    },
    async updateStreamerSettings(streamerId, patch) {
      const allowed = [
        'master_volume', 'global_cooldown_sec', 'queue_mode', 'alert_style',
        'tts_voice', 'tts_rate', 'auto_accept_redemptions', 'chat_commands_enabled',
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
    async createSession(streamerId) {
      const id = crypto.randomBytes(24).toString('hex');
      const nowMs = Date.now();
      const expiresAt = nowMs + 30 * 24 * 60 * 60 * 1000;
      await run('INSERT INTO sessions (id, streamer_id, created_at, expires_at) VALUES (?, ?, ?, ?)', [
        id, streamerId, nowMs, expiresAt,
      ]);
      return id;
    },
    async getSession(sessionId) {
      if (!sessionId) return null;
      const row = await get('SELECT * FROM sessions WHERE id = ? AND expires_at > ?', [sessionId, Date.now()]);
      return row || null;
    },
    async deleteSession(sessionId) {
      if (sessionId) await run('DELETE FROM sessions WHERE id = ?', [sessionId]);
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
    async deleteSound(id, streamerId, allowAnyUploaded = false, userId = '') {
      const existing = await this.getSoundById(id);
      if (!existing || existing.is_builtin) return false;
      if (userId) {
        const owner = existing.streamer_id ? await this.getStreamerById(existing.streamer_id) : null;
        if (existing.streamer_id !== streamerId && owner?.user_id !== userId) return false;
      } else if (!allowAnyUploaded && existing.streamer_id !== streamerId) {
        return false;
      }
      await run('DELETE FROM sounds WHERE id = ?', [id]);
      return existing;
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
          is_user_input_required, is_enabled, cooldown_sec, max_duration_sec,
          alert_style, image_url, is_mystery, mystery_category, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
          Math.max(0, Number(reward.cooldown_sec ?? 5)),
          Math.max(1, Number(reward.max_duration_sec ?? 15)),
          reward.alert_style || 'inherit',
          reward.image_url || '',
          reward.is_mystery ? 1 : 0,
          reward.mystery_category || 'All',
          Date.now(),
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
        'is_user_input_required', 'is_enabled', 'cooldown_sec', 'max_duration_sec',
        'alert_style', 'image_url', 'is_mystery', 'mystery_category',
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
      await run(
        `INSERT INTO redemptions (
          id, streamer_id, kick_redemption_id, reward_id, reward_title,
          sound_id, sound_title, redeemer_username, user_input, cost,
          status, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          entry.streamer_id,
          entry.kick_redemption_id || '',
          entry.reward_id || null,
          entry.reward_title || 'Sound Alert',
          entry.sound_id || null,
          entry.sound_title || '',
          entry.redeemer_username || 'Viewer',
          entry.user_input || '',
          Number(entry.cost || 0),
          entry.status || 'accepted',
          entry.source || 'dashboard_test',
          Date.now(),
        ]
      );
      return get('SELECT * FROM redemptions WHERE id = ?', [id]);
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
