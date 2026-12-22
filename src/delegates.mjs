import { randomToken, digestToken } from './auth-crypto.mjs';

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
export const DELEGATE_SESSION_SECONDS = 7 * 86400;
export const DELEGATE_UPLOAD_BYTES = 8 * 1024 * 1024;

// No wildcard management permission: new owner endpoints are denied by default.
const exact = new Map([
  ['/api/me', ['GET']], ['/api/rewards', ['GET', 'POST']],
  ['/api/sounds', ['GET']], ['/api/sounds/upload', ['POST']],
  ['/api/sounds/from-url', ['POST']], ['/api/media/upload-image', ['POST']],
  ['/api/kick/sync-rewards', ['POST']], ['/api/alerts/test', ['POST']],
  ['/api/streamer/claim-pause', ['POST']], ['/api/streamer/claim-status', ['GET']],
  ['/api/stream-markers', ['GET', 'POST']], ['/api/stream-context', ['GET', 'POST']],
]);
export function delegateRoute(path, method) {
  const target = path.replace(/^\/api\/delegate(?=\/)/, '/api');
  return exact.get(target)?.includes(method) ||
    (/^\/api\/rewards\/[A-Za-z0-9_-]{1,100}$/.test(target) && ['PATCH','DELETE'].includes(method))
    ? target : null;
}

export async function createDelegateStore({ client, run, get, all }) {
  await client.executeMultiple(`
    CREATE TABLE IF NOT EXISTS channel_delegates (
      streamer_id TEXT NOT NULL REFERENCES streamers(id) ON DELETE CASCADE,
      slot INTEGER NOT NULL CHECK(slot IN (1,2)),
      owner_id TEXT NOT NULL, kick_id TEXT NOT NULL, name TEXT NOT NULL,
      code_hash TEXT NOT NULL UNIQUE, session_hash TEXT UNIQUE,
      session_until INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
      last_login INTEGER,
      PRIMARY KEY(streamer_id,slot)
    );
  `);
  const bound = `EXISTS(SELECT 1 FROM streamers s JOIN users u ON u.id=s.user_id
    WHERE s.id=channel_delegates.streamer_id AND s.user_id=channel_delegates.owner_id
    AND s.kick_user_id=channel_delegates.kick_id AND s.is_demo=0 AND u.email_verified_at IS NOT NULL)`;
  return {
    list: (streamerId, ownerId) => all(
      'SELECT slot,name,created_at,last_login FROM channel_delegates WHERE streamer_id=? AND owner_id=? AND '+bound+' ORDER BY slot',
      [streamerId,ownerId]),
    async add(streamerId, ownerId, name) {
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 40 || /[\u0000-\u001f\u007f]/.test(name)) return null;
      const code = randomToken(), now = Date.now();
      // One atomic statement, bounded by the primary key and CHECK even across concurrent requests.
      const row = await get(`INSERT INTO channel_delegates(streamer_id,slot,owner_id,kick_id,name,code_hash,created_at)
        SELECT s.id, slots.slot, s.user_id,s.kick_user_id,?,?,? FROM streamers s
        CROSS JOIN (SELECT 1 AS slot UNION ALL SELECT 2) slots
        WHERE s.id=? AND s.user_id=? AND s.is_demo=0 AND COALESCE(s.kick_user_id,'')!=''
        AND NOT EXISTS(SELECT 1 FROM channel_delegates d WHERE d.streamer_id=s.id AND d.slot=slots.slot)
        ORDER BY slots.slot LIMIT 1 RETURNING slot,name`,
        [name.trim(),digestToken(code),now,streamerId,ownerId]);
      return row ? {...row,code} : null;
    },
    async revoke(streamerId, ownerId, slot) {
      return (await run('DELETE FROM channel_delegates WHERE streamer_id=? AND owner_id=? AND slot=?',[streamerId,ownerId,slot])).rowsAffected === 1;
    },
    async login(code) {
      if (typeof code !== 'string' || !tokenPattern.test(code)) return null;
      const token=randomToken(),now=Date.now();
      const row=await get('UPDATE channel_delegates SET session_hash=?,session_until=?,last_login=? WHERE code_hash=? AND '+bound+' RETURNING slot',
        [digestToken(token),now+DELEGATE_SESSION_SECONDS*1000,now,digestToken(code)]);
      return row ? token : null;
    },
    async session(token) {
      if (typeof token !== 'string' || !tokenPattern.test(token)) return null;
      return get('SELECT streamer_id,owner_id,kick_id,slot,name FROM channel_delegates WHERE session_hash=? AND session_until>? AND '+bound,
        [digestToken(token),Date.now()]);
    },
    async logout(token) {
      if (typeof token === 'string' && tokenPattern.test(token))
        await run('UPDATE channel_delegates SET session_hash=NULL,session_until=0 WHERE session_hash=?',[digestToken(token)]);
    },
  };
}

export function moderatorBootstrap(s, name, claim, legacy, chat, hour) {
  return { delegated:true, user:{displayName:name}, streamer:{
    id:s.id, username:s.username,kick_user_id:s.kick_user_id,is_demo:false,
    kick_connected:Boolean(s.access_token&&!s.kick_reconnect), claim_status:claim,
    legacy_pause:legacy, chat_write:chat, happy_hour:hour,
  }};
}
