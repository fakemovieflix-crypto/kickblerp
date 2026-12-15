import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './src/db.mjs';
import { parseMultipart } from './src/multipart.mjs';
import { createAlertHub } from './src/queue.mjs';
import { createR2Client } from './src/r2.mjs';
import {
  acceptKickRedemption,
  buildKickAuthorizeUrl,
  createKickReward,
  createPkcePair,
  deleteKickReward,
  exchangeKickCode,
  fetchKickUserAndChannel,
  getKickRewards,
  getValidStreamerToken,
  rejectKickRedemption,
  subscribeKickEvents,
  updateKickReward,
  verifyKickWebhookSignature,
} from './src/kick-api.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadDotEnv(envPath) {
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim();
    if (!(k in process.env)) {
      process.env[k] = v;
    }
  }
}

loadDotEnv(path.join(__dirname, '.env'));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.wave': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.mpga': 'audio/mpeg',
  '.mpeg': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.webm': 'audio/webm',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.3gp': 'audio/3gpp',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
};

const ALLOWED_AUDIO_EXT = new Set([
  '.mp3', '.mpga', '.mpeg', '.wav', '.wave', '.ogg', '.oga', '.opus',
  '.webm', '.m4a', '.mp4', '.3gp', '.aac', '.flac',
]);
const ALLOWED_IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);

export async function createApp({
  dataDir = path.join(__dirname, 'data'),
  publicDir = path.join(__dirname, 'public'),
  port = Number(process.env.PORT || 3456),
  enablePoller = true,
  r2Config = undefined,
  modPasscode = process.env.MOD_PASSCODE || '',
  tursoUrl = undefined,
  tursoAuthToken = undefined,
} = {}) {
  const audioDir = path.join(dataDir, 'builtin-audio');
  const uploadsDir = path.join(dataDir, 'uploads');
  const db = await createDatabase({ dataDir, audioDir, uploadsDir, tursoUrl, tursoAuthToken });
  const r2 = createR2Client(r2Config);

  const resolvedPasscode = String(modPasscode || '').trim();
  const requireModLogin = process.env.REQUIRE_MOD_LOGIN === '1';
  const allowAccounts = process.env.ALLOW_ACCOUNTS !== '0';
  const allowRemoteDashboard = process.env.ALLOW_REMOTE_DASHBOARD === '1' || Boolean(resolvedPasscode) || allowAccounts;
  const modCookieSecret = String(process.env.SESSION_SECRET || resolvedPasscode || 'kickblerp-local-secret');

  // Ephemeral PKCE state store: Map<state, { verifier, ownerUserId, createdAt }>
  const pkceStore = new Map();

  async function getKickConfig(req) {
    const hostHeader = req?.headers?.host || `localhost:${port}`;
    const proto = req?.headers?.['x-forwarded-proto'] || 'http';
    const inferredBase = `${proto}://${hostHeader}`;
    const publicBaseUrl = (process.env.PUBLIC_BASE_URL || (await db.getSetting('publicBaseUrl')) || inferredBase).replace(/\/+$/, '');
    const clientId = process.env.KICK_CLIENT_ID || (await db.getSetting('kickClientId')) || '';
    const clientSecret = process.env.KICK_CLIENT_SECRET || (await db.getSetting('kickClientSecret')) || '';
    const redirectUri = process.env.KICK_REDIRECT_URI || (await db.getSetting('kickRedirectUri')) || `${publicBaseUrl}/api/auth/kick/callback`;
    return { clientId, clientSecret, redirectUri, publicBaseUrl };
  }

  const hub = createAlertHub(db, () => getKickConfig(null));
  if (enablePoller) {
    hub.startBackgroundPoller(8000);
  }

  // Short-lived caches to avoid repeated remote Turso round-trips per request
  const userSessionCache = new Map();
  let cachedHasUsers = null;

  async function getHasAnyUsers() {
    if (cachedHasUsers === true) return true;
    const cnt = await db.countUsers();
    cachedHasUsers = cnt > 0;
    return cachedHasUsers;
  }

  function invalidateUserCache(userId) {
    for (const [sid, entry] of userSessionCache.entries()) {
      if (!userId || entry.user?.id === userId) {
        userSessionCache.delete(sid);
      }
    }
  }

  function parseCookies(req) {
    const raw = req.headers.cookie || '';
    const out = {};
    for (const pair of raw.split(';')) {
      const idx = pair.indexOf('=');
      if (idx === -1) continue;
      const k = pair.slice(0, idx).trim();
      const v = pair.slice(idx + 1).trim();
      out[k] = decodeURIComponent(v);
    }
    return out;
  }

  function signModToken(pass) {
    return crypto.createHmac('sha256', modCookieSecret).update('kb_mod:' + pass).digest('hex');
  }

  function safeEqualStrings(a, b) {
    const ha = crypto.createHash('sha256').update(String(a)).digest();
    const hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
  }

  function hasValidModCookie(req) {
    if (!resolvedPasscode) return true;
    const cookies = parseCookies(req);
    const token = cookies.kb_mod || '';
    if (!token) return false;
    return safeEqualStrings(token, signModToken(resolvedPasscode));
  }

  async function getFriendInviteCode() {
    let code = await db.getSetting('friendInviteCode');
    if (!code) {
      code = crypto.randomBytes(12).toString('hex');
      await db.setSetting('friendInviteCode', code);
    }
    return code;
  }

  function isLocalRequest(req) {
    if (
      req.headers['cf-connecting-ip'] ||
      req.headers['x-forwarded-for'] ||
      req.headers['x-forwarded-host'] ||
      req.headers['x-forwarded-proto'] ||
      req.headers['forwarded']
    ) {
      return false;
    }
    const rawHost = String(req.headers.host || '').toLowerCase();
    const hostname = rawHost.startsWith('[')
      ? rawHost.slice(0, rawHost.indexOf(']') + 1)
      : rawHost.split(':')[0];
    if (hostname && hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '[::1]') {
      return false;
    }
    const remote = req.socket?.remoteAddress || '';
    return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1' || remote === '';
  }

  async function getAuthenticatedUser(req) {
    const cookies = parseCookies(req);
    const sid = cookies.kb_user;
    if (!sid) return null;
    const cached = userSessionCache.get(sid);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.user;
    }
    const found = await db.getUserSession(sid);
    if (!found) {
      userSessionCache.delete(sid);
      return null;
    }
    userSessionCache.set(sid, { user: found.user, expiresAt: Date.now() + 30000 });
    if (userSessionCache.size > 500) {
      const firstKey = userSessionCache.keys().next().value;
      userSessionCache.delete(firstKey);
    }
    return found.user;
  }

  function buildUserSessionCookie(sessionId, req) {
    const isHttps = (req.headers['x-forwarded-proto'] || '').includes('https');
    return `kb_user=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${isHttps ? '; Secure' : ''}`;
  }

  function isAuthorizedDashboard(req, reqUser, hasAnyUsers) {
    if (reqUser) return true;
    if (resolvedPasscode) {
      if (isLocalRequest(req) && !requireModLogin && !hasAnyUsers) return true;
      return hasValidModCookie(req);
    }
    if (!isLocalRequest(req)) return false;
    if (requireModLogin || hasAnyUsers) return false;
    return true;
  }

  async function isOwnerUser(req, reqUser) {
    const ownerEmail = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
    if (ownerEmail) {
      return Boolean(reqUser && reqUser.email.toLowerCase() === ownerEmail);
    }
    if (!reqUser) return isLocalRequest(req);
    const first = await db.getFirstUser();
    return Boolean(first && first.id === reqUser.id);
  }

  async function getCurrentStreamer(req, reqUser = null) {
    if (reqUser) {
      if (reqUser.active_streamer_id) {
        const active = await db.getStreamerByIdForUser(reqUser.active_streamer_id, reqUser.id);
        if (active) return active;
      }
      const owned = await db.listStreamersForUser(reqUser.id);
      if (owned.length > 0) return owned[0];
      return null;
    }
    const cookies = parseCookies(req);
    const session = await db.getSession(cookies.kb_session);
    if (session) {
      const streamer = await db.getStreamerById(session.streamer_id);
      if (streamer && !streamer.user_id) return streamer;
    }
    const activeId = await db.getSetting('activeChannelId');
    if (activeId) {
      const active = await db.getStreamerById(activeId);
      if (active && !active.user_id) return active;
    }
    const connected = (await db.listConnectedStreamers()).filter((s) => !s.user_id);
    if (connected.length > 0) {
      return connected[0];
    }
    return db.getDemoStreamer();
  }

  function sendJson(res, status, data, extraHeaders = {}) {
    const body = JSON.stringify(data);
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    });
    res.end(body);
  }

  function sendError(res, status, message) {
    sendJson(res, status, { error: message });
  }

  function readBodyBuffer(req, maxBytes = 30 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      let total = 0;
      function rejectOversize() {
        chunks.length = 0;
        req.off('data', onData);
        reject(Object.assign(new Error('Payload too large'), { status: 413 }));
      }
      function onData(chunk) {
        total += chunk.length;
        if (total > maxBytes) {
          rejectOversize();
          return;
        }
        chunks.push(chunk);
      }
      if (Number(req.headers['content-length']) > maxBytes) {
        rejectOversize();
        return;
      }
      req.on('data', onData);
      req.once('end', () => resolve(Buffer.concat(chunks)));
      req.once('aborted', () => reject(new Error('Request aborted')));
      req.once('error', reject);
    });
  }

  async function readJsonBody(req) {
    const buf = await readBodyBuffer(req, 2 * 1024 * 1024);
    if (!buf.length) return {};
    try {
      return JSON.parse(buf.toString('utf8'));
    } catch {
      throw new Error('Invalid JSON body');
    }
  }

  const OVERLAY_CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'ngrok-skip-browser-warning, Range, Content-Type',
    'Access-Control-Max-Age': '86400',
  };

  function buildLocalObsHtml(baseUrl, overlayKey) {
    const safeBase = JSON.stringify(String(baseUrl || '').replace(/\/+$/, ''));
    const safeKey = JSON.stringify(String(overlayKey || ''));
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>KickBlerp OBS Local Overlay</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0; width: 100%; height: 100%;
      overflow: hidden; background: transparent;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .stage {
      position: relative; width: 100%; height: 100%;
      display: flex; align-items: flex-end; justify-content: center;
      padding: 28px; pointer-events: none;
    }
    .stage.style-meme-banner { align-items: flex-start; }
    .alert-card {
      display: flex; align-items: center; gap: 14px;
      min-width: 320px; max-width: 560px; padding: 14px 20px;
      border-radius: 16px; background: rgba(11, 14, 17, 0.92);
      border: 2px solid var(--accent, #53fc18);
      box-shadow: 0 12px 35px rgba(0, 0, 0, 0.55), 0 0 28px rgba(83, 252, 24, 0.28);
      color: #f8fafc; transform: translateY(28px) scale(0.95); opacity: 0;
      transition: transform 0.25s cubic-bezier(0.2, 0.9, 0.3, 1.1), opacity 0.22s ease;
    }
    .alert-card.visible { transform: translateY(0) scale(1); opacity: 1; }
    .alert-card.style-minimal-toast { padding: 10px 16px; border-radius: 999px; min-width: 240px; }
    .alert-card.style-audio-only { display: none !important; }
    .alert-thumb {
      width: 54px; height: 54px; border-radius: 12px; object-fit: cover;
      background: rgba(83, 252, 24, 0.14); display: grid; place-items: center;
      font-size: 24px; flex-shrink: 0;
    }
    .alert-meta { display: flex; flex-direction: column; gap: 3px; }
    .alert-headline { font-size: 16px; font-weight: 800; line-height: 1.25; }
    .alert-headline span.user { color: var(--accent, #53fc18); }
    .alert-sub { font-size: 13px; color: #cbd5e1; }
    .alert-tts { margin-top: 4px; font-size: 13.5px; font-style: italic; color: #ffffff; }
    .combo-pill {
      display: inline-block; margin-left: 8px; padding: 2px 9px; border-radius: 999px;
      font-size: 12px; font-weight: 900; letter-spacing: 0.04em;
      background: linear-gradient(135deg, #ffb800, #ff4757); color: #090b0e;
      box-shadow: 0 0 14px rgba(255, 184, 0, 0.55); vertical-align: middle;
    }
    .alert-card.hot-combo {
      border-color: #ffb800;
      box-shadow: 0 12px 35px rgba(0, 0, 0, 0.6), 0 0 34px rgba(255, 184, 0, 0.45);
    }
  </style>
</head>
<body>
  <div id="stage" class="stage">
    <div id="alertCard" class="alert-card">
      <div id="alertThumb" class="alert-thumb">🔊</div>
      <div class="alert-meta">
        <div id="alertHeadline" class="alert-headline"></div>
        <div id="alertSub" class="alert-sub"></div>
        <div id="alertTts" class="alert-tts"></div>
      </div>
    </div>
  </div>
  <script>
    (function () {
      const BASE_URL = ${safeBase};
      const OVERLAY_KEY = ${safeKey};
      const NGROK_HEADERS = { 'ngrok-skip-browser-warning': 'true' };

      const stage = document.getElementById('stage');
      const card = document.getElementById('alertCard');
      const thumb = document.getElementById('alertThumb');
      const headline = document.getElementById('alertHeadline');
      const sub = document.getElementById('alertSub');
      const ttsEl = document.getElementById('alertTts');

      const queue = [];
      let isPlaying = false;
      let paused = false;
      let currentAudio = null;
      let currentTimer = null;

      function esc(s) {
        return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      }

      async function resolveMediaUrl(urlPath) {
        if (!urlPath) return '';
        const full = urlPath.startsWith('http') ? urlPath : (BASE_URL + urlPath);
        if (!full.startsWith(BASE_URL)) return full;
        try {
          const res = await fetch(full, { headers: NGROK_HEADERS });
          if (!res.ok) return full;
          const blob = await res.blob();
          return URL.createObjectURL(blob);
        } catch {
          return full;
        }
      }

      async function showCard(alert) {
        const isHot = Number(alert.comboCount || 1) >= 3;
        stage.className = 'stage style-' + (alert.alertStyle || 'neon-card');
        card.className = 'alert-card style-' + (alert.alertStyle || 'neon-card') + (isHot ? ' hot-combo' : '') + ' visible';
        card.style.setProperty('--accent', alert.accentColor || '#53FC18');
        if (alert.imageUrl) {
          const imgSrc = await resolveMediaUrl(alert.imageUrl);
          thumb.innerHTML = '<img src="' + esc(imgSrc) + '" alt="" style="width:100%;height:100%;border-radius:12px;object-fit:cover;" />';
        } else {
          thumb.textContent = alert.isMystery ? '🎲' : '🔊';
        }
        const comboHtml = Number(alert.comboCount || 1) >= 2
          ? '<span class="combo-pill">🔥 ' + Number(alert.comboCount) + 'x COMBO!</span>'
          : '';
        headline.innerHTML = '<span class="user">' + esc(alert.redeemerUsername || 'Viewer') + '</span> redeemed ' + esc(alert.rewardTitle || 'Sound') + comboHtml;
        sub.textContent = (alert.isMystery ? '🎲 Mystery: ' : '') + (alert.soundTitle || 'Alert') + (alert.cost ? ' · ' + alert.cost + ' Kick pts' : '');
        ttsEl.textContent = alert.ttsText ? '"' + alert.ttsText + '"' : (alert.userInput ? '"' + alert.userInput + '"' : '');
      }

      function hideCard() { card.classList.remove('visible'); }

      function speakTts(text, rate) {
        return new Promise((resolve) => {
          if (!text || typeof window.speechSynthesis === 'undefined') return resolve();
          try {
            window.speechSynthesis.cancel();
            const utt = new SpeechSynthesisUtterance(text);
            utt.rate = Math.min(2, Math.max(0.6, Number(rate || 1.0)));
            utt.onend = () => resolve();
            utt.onerror = () => resolve();
            window.speechSynthesis.speak(utt);
          } catch { resolve(); }
        });
      }

      async function playSingleAlert(alert) {
        await showCard(alert);
        const audioSrc = alert.audioUrl ? await resolveMediaUrl(alert.audioUrl) : '';
        return new Promise((resolve) => {
          const maxMs = Math.max(1500, Number(alert.maxDurationSec || 15) * 1000);
          let settled = false;
          const finish = async () => {
            if (settled) return;
            settled = true;
            clearTimeout(currentTimer);
            if (currentAudio) { currentAudio.pause(); currentAudio = null; }
            if (audioSrc.startsWith('blob:')) URL.revokeObjectURL(audioSrc);
            if (alert.ttsText) await speakTts(alert.ttsText, alert.ttsRate);
            setTimeout(() => { hideCard(); resolve(); }, 450);
          };
          currentTimer = setTimeout(finish, maxMs);
          if (!audioSrc) {
            setTimeout(finish, alert.ttsText ? 300 : 2200);
            return;
          }
          const audio = new Audio(audioSrc);
          audio.volume = Math.min(1, Math.max(0, Number(alert.volume ?? 0.85)));
          currentAudio = audio;
          audio.addEventListener('ended', finish, { once: true });
          audio.addEventListener('error', finish, { once: true });
          audio.play().catch(() => setTimeout(finish, 2000));
        });
      }

      async function pumpQueue() {
        if (isPlaying || paused) return;
        const next = queue.shift();
        if (!next) return;
        isPlaying = true;
        await playSingleAlert(next);
        isPlaying = false;
        pumpQueue();
      }

      async function handleAlert(alert) {
        if (paused) return;
        if (alert.queueMode === 'overlap' && alert.audioUrl) {
          const src = await resolveMediaUrl(alert.audioUrl);
          const audio = new Audio(src);
          audio.volume = Math.min(1, Math.max(0, Number(alert.volume ?? 0.85)));
          audio.play().catch(() => {});
          showCard(alert);
          clearTimeout(handleAlert._hideTimer);
          handleAlert._hideTimer = setTimeout(hideCard, 3500);
          if (alert.ttsText) speakTts(alert.ttsText, alert.ttsRate);
          return;
        }
        queue.push(alert);
        pumpQueue();
      }

      function onSseEvent(eventName, rawData) {
        let data = {};
        try { data = JSON.parse(rawData || '{}'); } catch { return; }
        if (eventName === 'hello') paused = Boolean(data.paused);
        else if (eventName === 'alert') handleAlert(data);
        else if (eventName === 'control') {
          if (data.action === 'pause') paused = true;
          if (data.action === 'resume') { paused = false; pumpQueue(); }
          if (data.action === 'clear') queue.length = 0;
          if (data.action === 'skip' || data.action === 'clear') {
            if (currentAudio) { currentAudio.pause(); currentAudio.dispatchEvent(new Event('ended')); }
            if (typeof window.speechSynthesis !== 'undefined') window.speechSynthesis.cancel();
          }
        }
      }

      async function connectStream() {
        while (true) {
          try {
            const res = await fetch(BASE_URL + '/api/overlay/' + encodeURIComponent(OVERLAY_KEY) + '/events', {
              headers: NGROK_HEADERS,
              cache: 'no-store',
            });
            if (!res.ok || !res.body) throw new Error('Stream error');
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buf = '';
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buf += decoder.decode(value, { stream: true });
              let sep;
              while ((sep = buf.indexOf('\\n\\n')) !== -1) {
                const block = buf.slice(0, sep);
                buf = buf.slice(sep + 2);
                let ev = 'message';
                let dataLines = [];
                for (const line of block.split(/\\r?\\n/)) {
                  if (line.startsWith('event:')) ev = line.slice(6).trim();
                  else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
                }
                if (dataLines.length) onSseEvent(ev, dataLines.join('\\n'));
              }
            }
          } catch {}
          await new Promise((r) => setTimeout(r, 2000));
        }
      }

      connectStream();
    })();
  </script>
</body>
</html>`;
  }

  function serveFile(req, res, filePath, cacheControl = 'public, max-age=3600', extraHeaders = {}) {
    if (!fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const stat = fs.statSync(filePath);
    if (stat.isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';

    // Support HTTP Range requests so audio seeking works seamlessly in Chrome & OBS
    const range = req.headers.range;
    if (range) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
        if (start <= end && start < stat.size) {
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${stat.size}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
            'Content-Type': mime,
            'Cache-Control': cacheControl,
            ...extraHeaders,
          });
          fs.createReadStream(filePath, { start, end }).pipe(res);
          return;
        }
      }
    }

    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl,
      ...extraHeaders,
    });
    fs.createReadStream(filePath).pipe(res);
  }

  function safeResolve(baseDir, relPath) {
    const cleanRel = decodeURIComponent(relPath).replace(/^\/+/, '');
    const resolved = path.resolve(baseDir, cleanRel);
    if (!resolved.startsWith(path.resolve(baseDir))) return null;
    return resolved;
  }

  function buildModLoginHtml() {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>KickBlerp Studio · Moderator Sign In</title>
  <link rel="stylesheet" href="/styles.css" />
  <style>
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center;
      background: radial-gradient(circle at 20% 15%, rgba(124, 58, 237, 0.22), transparent 45%), #0b0c15;
      color: #f8fafc; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .login-card {
      width: min(420px, 92vw); padding: 30px 28px; border-radius: 22px;
      background: linear-gradient(145deg, #161826, #11131f);
      border: 1px solid rgba(167, 139, 250, 0.22);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.6), inset 0 1px 0 rgba(255,255,255,0.06);
      text-align: center;
    }
    .login-logo { width: 58px; height: 58px; margin: 0 auto 12px; display: block; }
    .login-card h1 { margin: 0 0 6px; font-size: 21px; font-weight: 800; letter-spacing: -0.02em; }
    .login-card p { margin: 0 0 22px; font-size: 13.5px; color: #94a3b8; line-height: 1.5; }
    .login-input {
      width: 100%; padding: 12px 14px; border-radius: 12px; font-size: 15px;
      background: #0d0f1a; color: #fff; border: 1px solid rgba(148, 163, 184, 0.25);
      outline: none; box-sizing: border-box; margin-bottom: 14px;
    }
    .login-input:focus { border-color: #8b5cf6; box-shadow: 0 0 0 3px rgba(139, 92, 246, 0.22); }
    .login-btn {
      width: 100%; padding: 12px 16px; border-radius: 12px; border: 0; cursor: pointer;
      background: linear-gradient(135deg, #7c3aed, #6366f1); color: #fff;
      font-size: 15px; font-weight: 700; box-shadow: 0 8px 24px rgba(124, 58, 237, 0.4);
    }
    .login-btn:disabled { opacity: 0.6; cursor: wait; }
    .login-err { margin-top: 12px; font-size: 13px; color: #fb7185; min-height: 18px; }
  </style>
</head>
<body>
  <form id="modLoginForm" class="login-card">
    <img src="/logo.svg" alt="KickBlerp" class="login-logo" />
    <h1>KickBlerp Cloud Studio</h1>
    <p>Enter your Moderator Passcode to manage sounds, Kick Channel Point rewards, and live OBS alerts.</p>
    <input id="passInput" class="login-input" type="password" placeholder="Moderator Passcode" autocomplete="current-password" required autofocus />
    <button id="loginBtn" class="login-btn" type="submit">Unlock Studio</button>
    <div id="errBox" class="login-err"></div>
  </form>
  <script>
    const form = document.getElementById('modLoginForm');
    const input = document.getElementById('passInput');
    const btn = document.getElementById('loginBtn');
    const err = document.getElementById('errBox');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.textContent = '';
      btn.disabled = true;
      try {
        const res = await fetch('/api/auth/moderator', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: input.value }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          err.textContent = data.error || 'Incorrect passcode';
          btn.disabled = false;
          input.select();
          return;
        }
        window.location.reload();
      } catch {
        err.textContent = 'Connection failed. Try again.';
        btn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
  }

  function buildAccountAuthHtml(defaultTab = 'login') {
    const startRegister = defaultTab === 'register';
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>KickBlerp · Sign In or Create Account</title>
  <link rel="icon" type="image/svg+xml" href="/logo.svg" />
  <link rel="stylesheet" href="/styles.css" />
  <style>
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 20px;
      background: radial-gradient(circle at 20% 15%, rgba(124, 58, 237, 0.24), transparent 45%),
                  radial-gradient(circle at 80% 85%, rgba(0, 230, 118, 0.12), transparent 45%), #0b0c15;
      color: #f8fafc; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    .auth-card {
      width: min(440px, 94vw); padding: 30px 28px; border-radius: 24px;
      background: linear-gradient(145deg, #161826, #10121e);
      border: 1px solid rgba(167, 139, 250, 0.24);
      box-shadow: 0 26px 70px rgba(0, 0, 0, 0.65), inset 0 1px 0 rgba(255,255,255,0.06);
    }
    .auth-head { text-align: center; margin-bottom: 20px; }
    .auth-logo { width: 58px; height: 58px; margin: 0 auto 10px; display: block; }
    .auth-head h1 { margin: 0 0 6px; font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
    .auth-head p { margin: 0; font-size: 13.5px; color: #94a3b8; line-height: 1.45; }
    .auth-tabs {
      display: grid; grid-template-columns: 1fr 1fr; gap: 6px; padding: 5px;
      border-radius: 14px; background: #0c0e18; border: 1px solid rgba(148,163,184,0.14);
      margin-bottom: 18px;
    }
    .auth-tab {
      padding: 10px 12px; border-radius: 10px; border: 0; background: transparent;
      color: #94a3b8; font-weight: 700; font-size: 13.5px; cursor: pointer;
    }
    .auth-tab.active {
      background: linear-gradient(135deg, #7c3aed, #6366f1); color: #fff;
      box-shadow: 0 4px 16px rgba(124, 58, 237, 0.35);
    }
    .auth-field { margin-bottom: 13px; }
    .auth-field label { display: block; font-size: 12px; font-weight: 600; color: #cbd5e1; margin-bottom: 6px; }
    .auth-input {
      width: 100%; padding: 11px 14px; border-radius: 12px; font-size: 14.5px;
      background: #0b0d17; color: #fff; border: 1px solid rgba(148, 163, 184, 0.22);
      outline: none; box-sizing: border-box;
    }
    .auth-input:focus { border-color: #8b5cf6; box-shadow: 0 0 0 3px rgba(139, 92, 246, 0.22); }
    .auth-btn {
      width: 100%; margin-top: 4px; padding: 12px 16px; border-radius: 12px; border: 0; cursor: pointer;
      background: linear-gradient(135deg, #7c3aed, #6366f1); color: #fff;
      font-size: 15px; font-weight: 700; box-shadow: 0 8px 24px rgba(124, 58, 237, 0.4);
    }
    .auth-btn:disabled { opacity: 0.6; cursor: wait; }
    .auth-err { margin-top: 12px; font-size: 13px; color: #fb7185; min-height: 18px; text-align: center; }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="auth-card">
    <div class="auth-head">
      <img src="/logo.svg" alt="KickBlerp" class="auth-logo" />
      <h1>KickBlerp Studio</h1>
      <p>Sign in or create an account to access your private soundboard, Kick rewards &amp; OBS alerts.</p>
    </div>
    <div class="auth-tabs">
      <button type="button" id="tabLoginBtn" class="auth-tab ${startRegister ? '' : 'active'}">Sign In</button>
      <button type="button" id="tabRegBtn" class="auth-tab ${startRegister ? 'active' : ''}">Create Account</button>
    </div>

    <form id="authForm">
      <div id="nameWrap" class="auth-field ${startRegister ? '' : 'hidden'}">
        <label for="authName">Creator / Channel Name</label>
        <input id="authName" class="auth-input" type="text" maxlength="40" placeholder="e.g. AlexStreams" />
      </div>
      <div class="auth-field">
        <label for="authEmail">Email Address</label>
        <input id="authEmail" class="auth-input" type="email" placeholder="you@example.com" autocomplete="email" required />
      </div>
      <div class="auth-field">
        <label for="authPass">Password (min 6 characters)</label>
        <input id="authPass" class="auth-input" type="password" minlength="6" placeholder="••••••••" autocomplete="current-password" required />
      </div>
      <button id="authSubmitBtn" class="auth-btn" type="submit">${startRegister ? 'Create My Dashboard' : 'Sign In to Dashboard'}</button>
      <div id="authErr" class="auth-err"></div>
    </form>
  </div>
  <script>
    let mode = ${startRegister ? "'register'" : "'login'"};
    const tabLogin = document.getElementById('tabLoginBtn');
    const tabReg = document.getElementById('tabRegBtn');
    const nameWrap = document.getElementById('nameWrap');
    const submitBtn = document.getElementById('authSubmitBtn');
    const errBox = document.getElementById('authErr');
    const form = document.getElementById('authForm');

    function setMode(next) {
      mode = next;
      errBox.textContent = '';
      tabLogin.classList.toggle('active', mode === 'login');
      tabReg.classList.toggle('active', mode === 'register');
      nameWrap.classList.toggle('hidden', mode === 'login');
      submitBtn.textContent = mode === 'login' ? 'Sign In to Dashboard' : 'Create My Dashboard';
      document.getElementById('authPass').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    }
    tabLogin.addEventListener('click', () => setMode('login'));
    tabReg.addEventListener('click', () => setMode('register'));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errBox.textContent = '';
      submitBtn.disabled = true;
      try {
        const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login';
        const payload = {
          email: document.getElementById('authEmail').value.trim(),
          password: document.getElementById('authPass').value,
          ...(mode === 'register' ? { displayName: document.getElementById('authName').value.trim() } : {}),
        };
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          errBox.textContent = data.error || 'Authentication failed';
          submitBtn.disabled = false;
          return;
        }
        window.location.href = '/';
      } catch {
        errBox.textContent = 'Connection error. Try again.';
        submitBtn.disabled = false;
      }
    });
  </script>
</body>
</html>`;
  }

  async function sanitizeStreamer(streamer, req, reqUser = null) {
    const cfg = await getKickConfig(req);
    const inviteCode = reqUser ? reqUser.invite_code : (await getFriendInviteCode());
    return {
      id: streamer.id,
      kick_user_id: streamer.kick_user_id,
      username: streamer.username,
      slug: streamer.slug,
      avatar_url: streamer.avatar_url,
      overlay_key: streamer.overlay_key,
      overlay_url: `${cfg.publicBaseUrl}/overlay/${streamer.overlay_key}`,
      board_url: `${cfg.publicBaseUrl}/u/${streamer.slug}`,
      friend_connect_url: `${cfg.publicBaseUrl}/api/auth/kick/login?invite=${inviteCode}`,
      webhook_url: `${cfg.publicBaseUrl}/api/webhooks/kick`,
      master_volume: streamer.master_volume,
      global_cooldown_sec: streamer.global_cooldown_sec,
      queue_mode: streamer.queue_mode,
      alert_style: streamer.alert_style,
      tts_voice: streamer.tts_voice,
      tts_rate: streamer.tts_rate,
      auto_accept_redemptions: Boolean(streamer.auto_accept_redemptions),
      chat_commands_enabled: Boolean(streamer.chat_commands_enabled),
      combo_enabled: streamer.combo_enabled !== 0,
      combo_window_sec: streamer.combo_window_sec ?? 20,
      is_demo: Boolean(streamer.is_demo),
      kick_connected: Boolean(streamer.access_token && !streamer.is_demo),
      overlay_clients: hub.getOverlayClientCount(streamer.id),
      queue_paused: hub.getQueueState(streamer.id).paused,
    };
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      const method = req.method.toUpperCase();

      // Healthcheck
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          time: Date.now(),
          db: db.isCloud ? 'turso' : 'sqlite',
          storage: r2.enabled ? 'r2' : 'local',
        });
      }

      // Fast public routes that never need auth/user DB queries
      if (method === 'OPTIONS' && (pathname.startsWith('/media/') || (pathname.startsWith('/api/overlay/') && pathname.endsWith('/events')))) {
        res.writeHead(204, OVERLAY_CORS_HEADERS);
        return res.end();
      }
      if (method === 'GET' && (pathname === '/logo.svg' || pathname === '/logo-red.svg' || pathname === '/styles.css')) {
        const staticPath = safeResolve(publicDir, pathname.slice(1));
        if (staticPath && fs.existsSync(staticPath)) {
          return serveFile(req, res, staticPath, 'no-cache');
        }
      }
      if (method === 'GET' && pathname.startsWith('/media/builtin/')) {
        const fp = safeResolve(audioDir, pathname.slice('/media/builtin/'.length));
        if (!fp) return sendError(res, 403, 'Forbidden');
        return serveFile(req, res, fp, 'public, max-age=3600', OVERLAY_CORS_HEADERS);
      }
      if (method === 'GET' && pathname.startsWith('/media/uploads/')) {
        const fp = safeResolve(uploadsDir, pathname.slice('/media/uploads/'.length));
        if (!fp) return sendError(res, 403, 'Forbidden');
        return serveFile(req, res, fp, 'public, max-age=3600', OVERLAY_CORS_HEADERS);
      }

      const reqUser = await getAuthenticatedUser(req);
      const hasAnyUsers = await getHasAnyUsers();

      // Multi-user Email + Password Registration & Login
      if (method === 'GET' && (pathname === '/login' || pathname === '/register')) {
        if (reqUser) {
          res.writeHead(302, { Location: '/' });
          return res.end();
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        return res.end(buildAccountAuthHtml(pathname === '/register' ? 'register' : 'login'));
      }

      if (method === 'POST' && pathname === '/api/auth/register') {
        if (!allowAccounts) return sendError(res, 403, 'Account registration is disabled');
        const body = await readJsonBody(req);
        try {
          const createdUser = await db.createUser({
            email: body.email,
            displayName: body.displayName,
            password: body.password,
          });
          cachedHasUsers = true;
          const userSessionId = await db.createUserSession(createdUser.id);
          return sendJson(
            res,
            201,
            {
              ok: true,
              user: {
                id: createdUser.id,
                email: createdUser.email,
                displayName: createdUser.display_name,
              },
            },
            { 'Set-Cookie': buildUserSessionCookie(userSessionId, req) }
          );
        } catch (err) {
          return sendError(res, err.status || 400, err.message);
        }
      }

      if (method === 'POST' && pathname === '/api/auth/login') {
        const body = await readJsonBody(req);
        const foundUser = await db.verifyUserCredentials(body.email, body.password);
        if (!foundUser) {
          return sendError(res, 401, 'Invalid email or password');
        }
        const userSessionId = await db.createUserSession(foundUser.id);
        return sendJson(
          res,
          200,
          {
            ok: true,
            user: {
              id: foundUser.id,
              email: foundUser.email,
              displayName: foundUser.display_name,
            },
          },
          { 'Set-Cookie': buildUserSessionCookie(userSessionId, req) }
        );
      }

      if (method === 'POST' && pathname === '/api/auth/user/logout') {
        const cookies = parseCookies(req);
        if (cookies.kb_user) {
          userSessionCache.delete(cookies.kb_user);
          await db.deleteUserSession(cookies.kb_user);
        }
        return sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': 'kb_user=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' }
        );
      }

      // Moderator passcode login / logout (when MOD_PASSCODE is configured)
      if (method === 'POST' && pathname === '/api/auth/moderator') {
        if (!resolvedPasscode) {
          return sendJson(res, 200, { ok: true });
        }
        const body = await readJsonBody(req);
        const attempt = String(body.passcode || '');
        if (!attempt || !safeEqualStrings(attempt, resolvedPasscode)) {
          return sendError(res, 401, 'Incorrect moderator passcode');
        }
        const isHttps = (req.headers['x-forwarded-proto'] || '').includes('https');
        return sendJson(
          res,
          200,
          { ok: true },
          {
            'Set-Cookie': `kb_mod=${encodeURIComponent(signModToken(resolvedPasscode))}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${isHttps ? '; Secure' : ''}`,
          }
        );
      }

      if (method === 'POST' && pathname === '/api/auth/moderator/logout') {
        return sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': 'kb_mod=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' }
        );
      }

      // Protect Dashboard & management APIs behind User Account (or MOD_PASSCODE)
      const isPublicRemoteRoute =
        pathname.startsWith('/media/') ||
        pathname.startsWith('/overlay/') ||
        (pathname.startsWith('/api/overlay/') && pathname.endsWith('/events')) ||
        pathname.startsWith('/u/') ||
        pathname.startsWith('/api/public/board/') ||
        pathname === '/api/webhooks/kick' ||
        pathname === '/api/auth/kick/login' ||
        pathname === '/api/auth/kick/callback' ||
        pathname === '/logo.svg' ||
        pathname === '/logo-red.svg' ||
        pathname === '/styles.css';

      if (!isPublicRemoteRoute && !isAuthorizedDashboard(req, reqUser, hasAnyUsers)) {
        if (!isLocalRequest(req) && !allowRemoteDashboard) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('KickBlerp Moderator Dashboard is local-only on the moderator PC.');
        }
        if (pathname.startsWith('/api/')) {
          return sendJson(res, 401, { error: 'Account login required', authRequired: true });
        }
        if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          return res.end(resolvedPasscode && !allowAccounts ? buildModLoginHtml() : (resolvedPasscode ? buildModLoginHtml() : buildAccountAuthHtml('login')));
        }
        return sendError(res, 401, 'Account login required');
      }

      // CORS Preflight for local OBS HTML overlay calling over ngrok
      if (method === 'OPTIONS' && (pathname.startsWith('/media/') || (pathname.startsWith('/api/overlay/') && pathname.endsWith('/events')))) {
        res.writeHead(204, OVERLAY_CORS_HEADERS);
        return res.end();
      }

      if (method === 'GET' && pathname === '/api/assets/logo.svg') {
        const svgPath = path.join(publicDir, 'logo.svg');
        const svg = fs.readFileSync(svgPath, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Content-Disposition': 'attachment; filename="kickblerp-animated-logo.svg"',
          'Cache-Control': 'no-store',
        });
        return res.end(svg);
      }

      if (method === 'GET' && pathname === '/api/assets/logo.html') {
        const svgPath = path.join(publicDir, 'logo.svg');
        const svg = fs.readFileSync(svgPath, 'utf8');
        const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>KickBlerp Animated Logo OBS</title>
  <style>
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: transparent; overflow: hidden; display: grid; place-items: center; }
    svg { width: 92vmin; height: 92vmin; }
  </style>
</head>
<body>${svg}</body>
</html>`;
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': 'attachment; filename="kickblerp-logo-obs.html"',
          'Cache-Control': 'no-store',
        });
        return res.end(html);
      }

      // Built-in, local uploaded & Cloudflare R2 media files
      if (method === 'GET' && pathname.startsWith('/media/builtin/')) {
        const fp = safeResolve(audioDir, pathname.slice('/media/builtin/'.length));
        if (!fp) return sendError(res, 403, 'Forbidden');
        return serveFile(req, res, fp, 'public, max-age=3600', OVERLAY_CORS_HEADERS);
      }
      if (method === 'GET' && pathname.startsWith('/media/r2/')) {
        if (!r2.enabled) return sendError(res, 404, 'Cloud storage not configured');
        const key = decodeURIComponent(pathname.slice('/media/r2/'.length)).replace(/^\/+/, '');
        if (!key || key.includes('..')) return sendError(res, 403, 'Forbidden');
        const upstream = await r2.getObject(key, req.headers.range || '');
        if (!upstream.ok && upstream.status !== 206) {
          return sendError(res, upstream.status === 404 ? 404 : 502, 'Cloud media not found');
        }
        const headers = {
          'Content-Type': upstream.headers.get('content-type') || MIME_TYPES[path.extname(key).toLowerCase()] || 'application/octet-stream',
          'Accept-Ranges': 'bytes',
          'Cache-Control': upstream.headers.get('cache-control') || 'public, max-age=31536000, immutable',
          ...OVERLAY_CORS_HEADERS,
        };
        const len = upstream.headers.get('content-length');
        if (len) headers['Content-Length'] = len;
        const cRange = upstream.headers.get('content-range');
        if (cRange) headers['Content-Range'] = cRange;
        res.writeHead(upstream.status, headers);
        if (upstream.body) {
          Readable.fromWeb(upstream.body).pipe(res);
        } else {
          res.end(Buffer.from(await upstream.arrayBuffer()));
        }
        return;
      }
      if (method === 'GET' && pathname.startsWith('/media/uploads/')) {
        const fp = safeResolve(uploadsDir, pathname.slice('/media/uploads/'.length));
        if (!fp) return sendError(res, 403, 'Forbidden');
        return serveFile(req, res, fp, 'public, max-age=3600', OVERLAY_CORS_HEADERS);
      }

      // OBS Overlay & Public Viewer Soundboard pages
      if (method === 'GET' && pathname.startsWith('/overlay/')) {
        return serveFile(req, res, path.join(publicDir, 'overlay.html'), 'no-store');
      }
      if (method === 'GET' && pathname.startsWith('/u/')) {
        return serveFile(req, res, path.join(publicDir, 'board.html'), 'no-store');
      }

      // Current session / bootstrap state
      if (method === 'GET' && pathname === '/api/me') {
        const streamer = await getCurrentStreamer(req, reqUser);
        const cfg = await getKickConfig(req);
        let channels = [];
        if (reqUser) {
          channels = await db.listStreamersForUser(reqUser.id);
        } else {
          const connectedList = (await db.listConnectedStreamers()).filter((s) => !s.user_id);
          const demo = await db.getDemoStreamer();
          channels = connectedList.length > 0 ? connectedList : (demo ? [demo] : []);
        }
        const ownerFlag = await isOwnerUser(req, reqUser);
        return sendJson(res, 200, {
          isOwner: ownerFlag,
          user: reqUser
            ? {
                id: reqUser.id,
                email: reqUser.email,
                displayName: reqUser.display_name,
                isOwner: ownerFlag,
              }
            : null,
          streamer: await sanitizeStreamer(streamer, req, reqUser),
          channels: channels.map((c) => ({
            id: c.id,
            username: c.username,
            slug: c.slug,
            kick_connected: Boolean(c.access_token && !c.is_demo),
          })),
          cloud: {
            db: db.isCloud ? 'turso' : 'sqlite',
            storage: r2.enabled ? 'r2' : 'local',
            modAuthEnabled: Boolean(resolvedPasscode),
            accountsEnabled: allowAccounts,
          },
          kickAppConfigured: Boolean(cfg.clientId && cfg.clientSecret),
          kickConfig: {
            clientId: cfg.clientId ? `${cfg.clientId.slice(0, 6)}...` : '',
            hasSecret: Boolean(cfg.clientSecret),
            redirectUri: cfg.redirectUri,
            publicBaseUrl: cfg.publicBaseUrl,
            envLocked: Boolean(process.env.KICK_CLIENT_ID),
          },
        });
      }

      if (method === 'POST' && pathname === '/api/moderator/switch-channel') {
        const body = await readJsonBody(req);
        const targetId = String(body.streamerId || '');
        if (reqUser) {
          const target = await db.getStreamerByIdForUser(targetId, reqUser.id);
          if (!target) return sendError(res, 404, 'Channel not found');
          await db.setUserActiveStreamer(reqUser.id, target.id);
          invalidateUserCache(reqUser.id);
          return sendJson(res, 200, { ok: true, streamer: await sanitizeStreamer(target, req, reqUser) });
        }
        const target = await db.getStreamerById(targetId);
        if (!target || target.user_id) return sendError(res, 404, 'Channel not found');
        await db.setSetting('activeChannelId', target.id);
        return sendJson(res, 200, { ok: true, streamer: await sanitizeStreamer(target, req, null) });
      }

      // Save Kick Developer App credentials from UI
      if (method === 'POST' && pathname === '/api/settings/kick') {
        if (!(await isOwnerUser(req, reqUser))) {
          return sendError(res, 403, 'Kick App credentials are managed by the server owner.');
        }
        const body = await readJsonBody(req);
        if (process.env.KICK_CLIENT_ID) {
          return sendError(res, 400, 'Kick credentials are locked by environment variables (.env).');
        }
        if (body.clientId !== undefined) await db.setSetting('kickClientId', String(body.clientId).trim());
        if (body.clientSecret !== undefined && body.clientSecret !== '') {
          await db.setSetting('kickClientSecret', String(body.clientSecret).trim());
        }
        if (body.redirectUri !== undefined) await db.setSetting('kickRedirectUri', String(body.redirectUri).trim());
        if (body.publicBaseUrl !== undefined) await db.setSetting('publicBaseUrl', String(body.publicBaseUrl).trim().replace(/\/+$/, ''));
        const cfg = await getKickConfig(req);
        return sendJson(res, 200, {
          ok: true,
          kickAppConfigured: Boolean(cfg.clientId && cfg.clientSecret),
          redirectUri: cfg.redirectUri,
          publicBaseUrl: cfg.publicBaseUrl,
        });
      }

      // Kick OAuth 2.1 + PKCE start
      if (method === 'GET' && pathname === '/api/auth/kick/login') {
        const inviteParam = url.searchParams.get('invite') || '';
        let ownerUserId = reqUser ? reqUser.id : '';
        if (inviteParam) {
          const inviter = await db.getUserByInviteCode(inviteParam);
          if (inviter) {
            ownerUserId = inviter.id;
          } else if (!isLocalRequest(req) && inviteParam !== (await getFriendInviteCode())) {
            res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
            return res.end('Valid friend invite link required.');
          }
        } else if (!reqUser) {
          if (!isLocalRequest(req) || hasAnyUsers) {
            res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
            return res.end('Valid friend invite link or login required.');
          }
        }
        const cfg = await getKickConfig(req);
        if (!cfg.clientId || !cfg.clientSecret) {
          res.writeHead(302, { Location: '/?error=configure_kick_app' });
          return res.end();
        }
        const { verifier, challenge, state } = createPkcePair();
        pkceStore.set(state, { verifier, ownerUserId, createdAt: Date.now() });
        // Prune stale states older than 15 minutes
        for (const [k, v] of pkceStore.entries()) {
          if (Date.now() - v.createdAt > 15 * 60 * 1000) pkceStore.delete(k);
        }
        const authUrl = buildKickAuthorizeUrl({
          clientId: cfg.clientId,
          redirectUri: cfg.redirectUri,
          codeChallenge: challenge,
          state,
        });
        res.writeHead(302, { Location: authUrl });
        return res.end();
      }

      // Kick OAuth 2.1 callback
      if (method === 'GET' && pathname === '/api/auth/kick/callback') {
        const code = url.searchParams.get('code');
        const state = url.searchParams.get('state');
        const oauthError = url.searchParams.get('error');
        if (oauthError) {
          res.writeHead(302, { Location: `/?error=${encodeURIComponent(oauthError)}` });
          return res.end();
        }
        const entry = state ? pkceStore.get(state) : null;
        if (!code || !entry) {
          res.writeHead(302, { Location: '/?error=invalid_oauth_state' });
          return res.end();
        }
        pkceStore.delete(state);

        const cfg = await getKickConfig(req);
        const tokenData = await exchangeKickCode({
          clientId: cfg.clientId,
          clientSecret: cfg.clientSecret,
          redirectUri: cfg.redirectUri,
          code,
          codeVerifier: entry.verifier,
        });
        const profile = await fetchKickUserAndChannel(tokenData.access_token);
        const ownerUserId = entry.ownerUserId || '';
        const streamer = await db.upsertKickStreamer({
          kickUserId: profile.kickUserId,
          username: profile.username,
          slug: profile.slug,
          avatarUrl: profile.avatarUrl,
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token || '',
          expiresIn: tokenData.expires_in || 3600,
          userId: ownerUserId,
        });

        // First-time Kick connection: migrate custom sounds & rewards from starter studio
        let starterSource = null;
        if (ownerUserId) {
          const userStreamers = await db.listStreamersForUser(ownerUserId);
          starterSource = userStreamers.find((s) => s.is_demo === 1 && s.id !== streamer.id) || null;
        } else {
          starterSource = await db.getDemoStreamer();
        }
        if (starterSource && (await db.listRewards(streamer.id)).length === 0) {
          const starterSounds = await db.listSoundsForStreamer(starterSource.id, { scope: 'mine' });
          const soundIdMap = new Map();
          for (const ds of starterSounds) {
            const copied = await db.createSound({
              streamer_id: streamer.id,
              title: ds.title,
              category: ds.category,
              tags: ds.tags,
              audio_url: ds.audio_url,
              image_url: ds.image_url,
              mime_type: ds.mime_type,
              duration_ms: ds.duration_ms,
              volume: ds.volume,
              is_public: Boolean(ds.is_public),
            });
            soundIdMap.set(ds.id, copied.id);
          }
          for (const dr of await db.listRewards(starterSource.id)) {
            await db.createReward({
              streamer_id: streamer.id,
              title: dr.title,
              cost: dr.cost,
              description: dr.description,
              background_color: dr.background_color,
              sound_id: soundIdMap.get(dr.sound_id) || dr.sound_id,
              chat_command: dr.chat_command,
              tts_enabled: Boolean(dr.tts_enabled),
              tts_template: dr.tts_template,
              is_user_input_required: Boolean(dr.is_user_input_required),
              is_enabled: Boolean(dr.is_enabled),
              cooldown_sec: dr.cooldown_sec,
              max_duration_sec: dr.max_duration_sec,
              alert_style: dr.alert_style,
              image_url: dr.image_url,
              is_mystery: Boolean(dr.is_mystery),
              mystery_category: dr.mystery_category || 'All',
            });
          }
        }

        if (ownerUserId) {
          await db.setUserActiveStreamer(ownerUserId, streamer.id);
          invalidateUserCache(ownerUserId);
        }

        // Try subscribing to Kick webhooks if publicBaseUrl is HTTPS
        if (cfg.publicBaseUrl.startsWith('https://')) {
          subscribeKickEvents(tokenData.access_token, profile.kickUserId).catch(() => {});
        }

        const sessionId = await db.createSession(streamer.id);
        if (!isLocalRequest(req) && !reqUser) {
          const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
          const obsUrl = `${cfg.publicBaseUrl}/overlay/${streamer.overlay_key}`;
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          return res.end(`<!doctype html><html><body style="font-family:sans-serif;background:#0b0e11;color:#f1f5f9;display:grid;place-items:center;min-height:100vh;margin:0;"><div style="max-width:540px;background:#14181e;border:1px solid #262e39;border-radius:16px;padding:28px;"><h2 style="color:#53fc18;margin-top:0;">Kick Channel Connected: ${esc(streamer.username)}</h2><p>Your moderator can now upload unlimited sounds and manage Channel Point Rewards from their dashboard.</p><p><strong>Paste this URL into your OBS Studio Browser Source (1920x1080):</strong></p><input readonly value="${esc(obsUrl)}" onclick="this.select()" style="width:100%;padding:10px;border-radius:8px;border:1px solid #262e39;background:#1b2129;color:#53fc18;font-weight:700;"/><p style="color:#94a3b8;font-size:13px;margin-top:14px;">Remember to check "Control audio via OBS" in OBS Browser Source properties. You can close this tab now.</p></div></body></html>`);
        }
        res.writeHead(302, {
          Location: '/?connected=1',
          'Set-Cookie': `kb_session=${encodeURIComponent(sessionId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
        });
        return res.end();
      }

      if (method === 'POST' && pathname === '/api/auth/logout') {
        const cookies = parseCookies(req);
        await db.deleteSession(cookies.kb_session);
        return sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': 'kb_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' }
        );
      }

      // Streamer settings & overlay controls
      if (method === 'PATCH' && pathname === '/api/streamer/settings') {
        const streamer = await getCurrentStreamer(req, reqUser);
        const body = await readJsonBody(req);
        const updated = await db.updateStreamerSettings(streamer.id, body);
        return sendJson(res, 200, { streamer: await sanitizeStreamer(updated, req, reqUser) });
      }

      if (method === 'POST' && pathname === '/api/streamer/rotate-overlay-key') {
        const streamer = await getCurrentStreamer(req, reqUser);
        await db.rotateOverlayKey(streamer.id);
        const updated = await db.getStreamerById(streamer.id);
        return sendJson(res, 200, { streamer: await sanitizeStreamer(updated, req, reqUser) });
      }

      if (method === 'GET' && pathname === '/api/streamer/obs-local-file') {
        const streamer = await getCurrentStreamer(req, reqUser);
        const cfg = await getKickConfig(req);
        const html = buildLocalObsHtml(cfg.publicBaseUrl, streamer.overlay_key);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Disposition': 'attachment; filename="kickblerp-obs.html"',
          'Cache-Control': 'no-store',
        });
        return res.end(html);
      }

      // Sound Library (Unlimited!)
      if (method === 'GET' && pathname === '/api/sounds') {
        const streamer = await getCurrentStreamer(req, reqUser);
        const q = url.searchParams.get('q') || '';
        const category = url.searchParams.get('category') || '';
        const scope = url.searchParams.get('scope') || 'all';
        const sounds = await db.listSoundsForStreamer(streamer.id, {
          q,
          category,
          scope,
          userId: reqUser?.id || '',
        });
        return sendJson(res, 200, { sounds });
      }

      if (method === 'POST' && pathname === '/api/sounds/upload') {
        const streamer = await getCurrentStreamer(req, reqUser);
        if (!streamer) {
          return sendError(res, 400, 'No active studio channel found. Please refresh and try again.');
        }
        const contentType = req.headers['content-type'] || '';
        if (!contentType.includes('multipart/form-data')) {
          return sendError(res, 400, 'Expected multipart/form-data');
        }
        let rawBuf;
        try {
          rawBuf = await readBodyBuffer(req, 50 * 1024 * 1024);
        } catch (err) {
          if (err?.status === 413) {
            return sendJson(res, 413, {
              error: 'The full upload exceeds 50 MB. Trim the audio or choose a smaller image.',
            }, { Connection: 'close' });
          }
          throw err;
        }
        const { fields, files } = parseMultipart(rawBuf, contentType);
        const audioFile = files.find((f) => f.fieldName === 'audio') || files[0];
        if (!audioFile || !audioFile.data.length) {
          return sendError(res, 400, 'No audio file provided');
        }
        const ext = path.extname(audioFile.filename).toLowerCase() || '.mp3';
        if (!ALLOWED_AUDIO_EXT.has(ext)) {
          return sendError(res, 400, `Unsupported audio format (${ext}). Supported: MP3, WAV, OGG, OPUS, WebM, M4A, MP4, AAC, FLAC.`);
        }
        const audioMime = audioFile.contentType || MIME_TYPES[ext] || 'audio/mpeg';
        const audioFilename = `${crypto.randomUUID()}${ext}`;
        let audioUrl = `/media/uploads/${audioFilename}`;
        if (r2.enabled) {
          const uploaded = await r2.putObject(`uploads/${audioFilename}`, audioFile.data, audioMime);
          audioUrl = uploaded.url;
        } else {
          fs.writeFileSync(path.join(uploadsDir, audioFilename), audioFile.data);
        }

        let imageUrl = (fields.imageUrl || '').trim();
        const imageFile = files.find((f) => f.fieldName === 'image');
        if (imageFile && imageFile.data.length) {
          const imgExt = path.extname(imageFile.filename).toLowerCase();
          if (ALLOWED_IMAGE_EXT.has(imgExt)) {
            const imgFilename = `${crypto.randomUUID()}${imgExt}`;
            const imgMime = imageFile.contentType || MIME_TYPES[imgExt] || 'application/octet-stream';
            if (r2.enabled) {
              const imgUp = await r2.putObject(`uploads/${imgFilename}`, imageFile.data, imgMime);
              imageUrl = imgUp.url;
            } else {
              fs.writeFileSync(path.join(uploadsDir, imgFilename), imageFile.data);
              imageUrl = `/media/uploads/${imgFilename}`;
            }
          }
        }

        const title = (fields.title || path.basename(audioFile.filename, ext) || 'Untitled Sound').trim().slice(0, 80);
        const sound = await db.createSound({
          streamer_id: streamer.id,
          title,
          category: (fields.category || 'Custom').trim().slice(0, 32),
          tags: (fields.tags || '').trim().slice(0, 120),
          audio_url: audioUrl,
          image_url: imageUrl,
          mime_type: audioMime,
          duration_ms: Number(fields.durationMs || 3000),
          volume: Number(fields.volume ?? 1.0),
          is_public: fields.isPublic === 'true' || fields.isPublic === '1',
        });

        return sendJson(res, 201, { sound });
      }

      if (method === 'POST' && pathname === '/api/sounds/from-url') {
        const streamer = await getCurrentStreamer(req, reqUser);
        const body = await readJsonBody(req);
        const audioUrl = String(body.audioUrl || '').trim();
        if (!/^https?:\/\//i.test(audioUrl)) {
          return sendError(res, 400, 'Please provide a valid http(s) audio URL');
        }
        const title = String(body.title || 'Imported Sound').trim().slice(0, 80);
        const sound = await db.createSound({
          streamer_id: streamer.id,
          title,
          category: String(body.category || 'Custom').trim().slice(0, 32),
          tags: String(body.tags || '').trim().slice(0, 120),
          audio_url: audioUrl,
          image_url: String(body.imageUrl || '').trim(),
          mime_type: 'audio/mpeg',
          duration_ms: Number(body.durationMs || 4000),
          volume: Number(body.volume ?? 1.0),
          is_public: body.isPublic === true,
        });
        return sendJson(res, 201, { sound });
      }

      if (method === 'PATCH' && pathname.startsWith('/api/sounds/')) {
        const streamer = await getCurrentStreamer(req, reqUser);
        const soundId = pathname.slice('/api/sounds/'.length);
        const body = await readJsonBody(req);
        const updated = await db.updateSound(soundId, streamer.id, body, !reqUser && isLocalRequest(req), reqUser?.id || '');
        if (!updated) return sendError(res, 404, 'Sound not found or not owned by you');
        return sendJson(res, 200, { sound: updated });
      }

      if (method === 'DELETE' && pathname.startsWith('/api/sounds/')) {
        const streamer = await getCurrentStreamer(req, reqUser);
        const soundId = pathname.slice('/api/sounds/'.length);
        const deleted = await db.deleteSound(soundId, streamer.id, !reqUser && isLocalRequest(req), reqUser?.id || '');
        if (!deleted) return sendError(res, 404, 'Sound not found or cannot delete built-in sound');
        if ((await db.countSoundsByAudioUrl(deleted.audio_url)) === 0) {
          const r2Key = r2.extractKeyFromUrl(deleted.audio_url);
          if (r2Key && r2.enabled) {
            await r2.deleteObject(r2Key).catch(() => {});
          } else if (deleted.audio_url?.startsWith('/media/uploads/')) {
            const fp = safeResolve(uploadsDir, deleted.audio_url.slice('/media/uploads/'.length));
            if (fp && fs.existsSync(fp)) fs.unlinkSync(fp);
          }
        }
        const imgR2Key = r2.extractKeyFromUrl(deleted.image_url);
        if (imgR2Key && r2.enabled) {
          await r2.deleteObject(imgR2Key).catch(() => {});
        } else if (deleted.image_url?.startsWith('/media/uploads/')) {
          const imgFp = safeResolve(uploadsDir, deleted.image_url.slice('/media/uploads/'.length));
          if (imgFp && fs.existsSync(imgFp)) fs.unlinkSync(imgFp);
        }
        return sendJson(res, 200, { ok: true });
      }

      // Channel Point Rewards
      if (method === 'GET' && pathname === '/api/rewards') {
        const streamer = await getCurrentStreamer(req, reqUser);
        return sendJson(res, 200, { rewards: await db.listRewards(streamer.id) });
      }

      if (method === 'POST' && pathname === '/api/rewards') {
        const streamer = await getCurrentStreamer(req, reqUser);
        const body = await readJsonBody(req);
        if (!body.title || !String(body.title).trim()) {
          return sendError(res, 400, 'Reward title is required');
        }
        let kickRewardId = '';
        let kickSyncWarning = '';
        if (body.syncToKick && streamer.access_token && !streamer.is_demo) {
          try {
            const cfg = await getKickConfig(req);
            const token = await getValidStreamerToken(db, streamer, cfg);
            const created = await createKickReward(token, body);
            kickRewardId = String(created?.id || '');
          } catch (err) {
            kickSyncWarning = err.message;
          }
        }
        const reward = await db.createReward({
          streamer_id: streamer.id,
          kick_reward_id: kickRewardId,
          title: String(body.title).trim().slice(0, 45),
          cost: Math.max(1, Number(body.cost || 100)),
          description: String(body.description || '').slice(0, 200),
          background_color: body.background_color || '#53FC18',
          sound_id: body.sound_id || null,
          chat_command: String(body.chat_command || '').trim(),
          tts_enabled: Boolean(body.tts_enabled),
          tts_template: body.tts_template || '{user} says: {input}',
          is_user_input_required: Boolean(body.is_user_input_required),
          is_enabled: body.is_enabled !== false,
          cooldown_sec: Number(body.cooldown_sec ?? 5),
          max_duration_sec: Number(body.max_duration_sec ?? 15),
          alert_style: body.alert_style || 'inherit',
          image_url: body.image_url || '',
          is_mystery: Boolean(body.is_mystery),
          mystery_category: String(body.mystery_category || 'All'),
        });
        return sendJson(res, 201, { reward, kickSyncWarning });
      }

      if (method === 'PATCH' && pathname.startsWith('/api/rewards/')) {
        const streamer = await getCurrentStreamer(req, reqUser);
        const rewardId = pathname.slice('/api/rewards/'.length);
        const body = await readJsonBody(req);
        const updated = await db.updateReward(rewardId, streamer.id, body);
        if (!updated) return sendError(res, 404, 'Reward not found');

        let kickSyncWarning = '';
        if (updated.kick_reward_id && streamer.access_token && !streamer.is_demo) {
          try {
            const cfg = await getKickConfig(req);
            const token = await getValidStreamerToken(db, streamer, cfg);
            await updateKickReward(token, updated.kick_reward_id, updated);
          } catch (err) {
            kickSyncWarning = err.message;
          }
        }
        return sendJson(res, 200, { reward: updated, kickSyncWarning });
      }

      if (method === 'DELETE' && pathname.startsWith('/api/rewards/')) {
        const streamer = await getCurrentStreamer(req, reqUser);
        const rewardId = pathname.slice('/api/rewards/'.length);
        const deleted = await db.deleteReward(rewardId, streamer.id);
        if (!deleted) return sendError(res, 404, 'Reward not found');

        if (deleted.kick_reward_id && streamer.access_token && !streamer.is_demo) {
          try {
            const cfg = await getKickConfig(req);
            const token = await getValidStreamerToken(db, streamer, cfg);
            await deleteKickReward(token, deleted.kick_reward_id);
          } catch {
            // Ignore remote delete error if already deleted on Kick
          }
        }
        return sendJson(res, 200, { ok: true });
      }

      // Sync & import existing Kick Channel Rewards
      if (method === 'POST' && pathname === '/api/kick/sync-rewards') {
        const streamer = await getCurrentStreamer(req, reqUser);
        if (!streamer.access_token || streamer.is_demo) {
          return sendError(res, 400, 'Connect your Kick account first to sync live Kick Channel Point rewards.');
        }
        const cfg = await getKickConfig(req);
        const token = await getValidStreamerToken(db, streamer, cfg);
        const remoteRewards = await getKickRewards(token);
        let imported = 0;
        let pushed = 0;

        for (const rr of remoteRewards) {
          const existing =
            (await db.findRewardByKickId(streamer.id, rr.id)) ||
            (await db.findRewardByTitle(streamer.id, rr.title));
          if (existing) {
            await db.updateReward(existing.id, streamer.id, {
              kick_reward_id: String(rr.id),
              cost: rr.cost ?? existing.cost,
              is_enabled: rr.is_enabled ?? existing.is_enabled,
            });
          } else {
            await db.createReward({
              streamer_id: streamer.id,
              kick_reward_id: String(rr.id),
              title: rr.title,
              cost: rr.cost || 100,
              description: rr.description || '',
              background_color: rr.background_color || '#53FC18',
              is_user_input_required: Boolean(rr.is_user_input_required),
              is_enabled: rr.is_enabled !== false,
            });
            imported += 1;
          }
        }

        // Push local rewards that don't have a kick_reward_id yet
        const localRewards = await db.listRewards(streamer.id);
        for (const lr of localRewards) {
          if (!lr.kick_reward_id) {
            try {
              const created = await createKickReward(token, lr);
              if (created?.id) {
                await db.updateReward(lr.id, streamer.id, { kick_reward_id: String(created.id) });
                pushed += 1;
              }
            } catch {
              // Skip if Kick limits or validation reject individual reward
            }
          }
        }

        let webhookStatus = [];
        if (cfg.publicBaseUrl.startsWith('https://') && streamer.kick_user_id) {
          webhookStatus = await subscribeKickEvents(token, streamer.kick_user_id);
        }

        return sendJson(res, 200, {
          ok: true,
          imported,
          pushed,
          rewards: await db.listRewards(streamer.id),
          webhookStatus,
        });
      }

      // Test / Simulate Trigger in OBS Overlay
      if (method === 'POST' && pathname === '/api/alerts/test') {
        const streamer = await getCurrentStreamer(req, reqUser);
        const body = await readJsonBody(req);
        const reward = body.rewardId ? await db.getRewardById(body.rewardId) : null;
        const sound = body.soundId ? await db.getSoundById(body.soundId) : null;
        if (reward && reward.streamer_id !== streamer.id) {
          return sendError(res, 403, 'Reward does not belong to current channel');
        }
        if (sound && !sound.is_builtin && !sound.is_public && sound.streamer_id !== streamer.id) {
          const owner = sound.streamer_id ? await db.getStreamerById(sound.streamer_id) : null;
          if (!reqUser || owner?.user_id !== reqUser.id) {
            return sendError(res, 403, 'Sound does not belong to your account');
          }
        }
        const result = await hub.dispatchSoundAlert({
          streamer,
          reward,
          sound,
          redeemerUsername: body.username || streamer.username || 'KickViewer',
          userInput: body.userInput || '',
          cost: reward?.cost || 0,
          source: body.source || 'dashboard_test',
          bypassCooldown: body.bypassCooldown !== false,
        });
        return sendJson(res, 200, result);
      }

      if (method === 'POST' && pathname === '/api/overlay/control') {
        const streamer = await getCurrentStreamer(req, reqUser);
        const body = await readJsonBody(req);
        const state = hub.sendControl(streamer.id, body.action || 'skip');
        return sendJson(res, 200, { ok: true, ...state });
      }

      // Redemptions history & manual accept/reject
      if (method === 'GET' && pathname === '/api/redemptions') {
        const streamer = await getCurrentStreamer(req, reqUser);
        return sendJson(res, 200, { redemptions: await db.listRedemptions(streamer.id, 60) });
      }

      if (method === 'POST' && pathname.startsWith('/api/redemptions/') && pathname.endsWith('/action')) {
        const streamer = await getCurrentStreamer(req, reqUser);
        const id = pathname.slice('/api/redemptions/'.length, -'/action'.length);
        const body = await readJsonBody(req);
        const action = body.action === 'reject' ? 'rejected' : 'accepted';
        const row = await db.updateRedemptionStatus(id, streamer.id, action);
        if (!row) return sendError(res, 404, 'Redemption not found');

        if (row.kick_redemption_id && streamer.access_token && !streamer.is_demo) {
          try {
            const cfg = await getKickConfig(req);
            const token = await getValidStreamerToken(db, streamer, cfg);
            if (action === 'accepted') await acceptKickRedemption(token, row.kick_redemption_id);
            else await rejectKickRedemption(token, row.kick_redemption_id);
          } catch {
            // Non-fatal if already resolved on Kick
          }
        }
        return sendJson(res, 200, { redemption: row });
      }

      // Public Viewer Soundboard API
      if (method === 'GET' && pathname.startsWith('/api/public/board/')) {
        const slug = decodeURIComponent(pathname.slice('/api/public/board/'.length));
        const streamer = await db.getStreamerBySlug(slug);
        if (!streamer) return sendError(res, 404, 'Channel soundboard not found');
        const rewards = (await db.listRewards(streamer.id)).filter((r) => r.is_enabled);
        const sounds = await db.listSoundsForStreamer(streamer.id, { scope: 'mine' });
        return sendJson(res, 200, {
          channel: {
            username: streamer.username,
            slug: streamer.slug,
            avatar_url: streamer.avatar_url,
          },
          rewards,
          sounds,
        });
      }

      // SSE Stream for Dashboard
      if (method === 'GET' && pathname === '/api/dashboard/events') {
        const streamer = await getCurrentStreamer(req, reqUser);
        req.setTimeout(0);
        res.setTimeout(0);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        hub.addDashboardClient(streamer.id, res);
        return;
      }

      // SSE Stream for OBS Browser Source Overlay
      if (method === 'GET' && pathname.startsWith('/api/overlay/') && pathname.endsWith('/events')) {
        const key = pathname.slice('/api/overlay/'.length, -'/events'.length);
        const streamer = await db.getStreamerByOverlayKey(key);
        if (!streamer) return sendError(res, 404, 'Invalid overlay key');
        req.setTimeout(0);
        res.setTimeout(0);
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          ...OVERLAY_CORS_HEADERS,
        });
        const isPreviewClient = url.searchParams.get('preview') === '1';
        hub.addOverlayClient(streamer.id, res, isPreviewClient);
        return;
      }

      // Official Kick Webhook Receiver
      if (method === 'POST' && pathname === '/api/webhooks/kick') {
        const rawBody = await readBodyBuffer(req, 2 * 1024 * 1024);
        const skipVerify = process.env.KICK_SKIP_WEBHOOK_VERIFY === '1';
        if (!skipVerify) {
          const check = await verifyKickWebhookSignature(req.headers, rawBody);
          if (!check.valid) {
            return sendError(res, 401, `Invalid Kick webhook signature: ${check.reason}`);
          }
        }

        const eventType = String(req.headers['kick-event-type'] || '');
        const payload = JSON.parse(rawBody.toString('utf8') || '{}');

        if (eventType === 'channel.reward.redemption.updated') {
          const broadcasterId = payload?.broadcaster?.user_id || payload?.broadcaster_user_id;
          const streamer = broadcasterId ? await db.getStreamerByKickId(broadcasterId) : null;
          if (!streamer) {
            return sendJson(res, 200, { ok: true, ignored: 'Unknown broadcaster' });
          }
          const result = await hub.processKickRedemptionEvent(streamer, payload, 'kick_webhook');
          return sendJson(res, 200, { ok: true, result });
        }

        if (eventType === 'chat.message.sent') {
          const broadcasterId = payload?.broadcaster?.user_id || payload?.broadcaster_user_id;
          const streamer = broadcasterId ? await db.getStreamerByKickId(broadcasterId) : null;
          if (!streamer || !streamer.chat_commands_enabled) {
            return sendJson(res, 200, { ok: true, ignored: true });
          }
          const content = String(payload?.content || '').trim();
          const firstWord = content.split(/\s+/)[0];
          const rest = content.slice(firstWord.length).trim();
          if (firstWord.startsWith('!')) {
            const reward = await db.findRewardByChatCommand(streamer.id, firstWord);
            if (reward) {
              const sender = payload?.sender?.username || 'KickChatter';
              const result = await hub.dispatchSoundAlert({
                streamer,
                reward,
                redeemerUsername: sender,
                userInput: rest,
                cost: 0,
                source: 'chat_command',
              });
              return sendJson(res, 200, { ok: true, result });
            }
          }
          return sendJson(res, 200, { ok: true });
        }

        return sendJson(res, 200, { ok: true, eventType });
      }

      // Static files in /public
      let staticRel = pathname === '/' ? 'index.html' : pathname.slice(1);
      const staticPath = safeResolve(publicDir, staticRel);
      if (staticPath && fs.existsSync(staticPath) && fs.statSync(staticPath).isFile()) {
        return serveFile(req, res, staticPath, 'no-cache');
      }

      return sendError(res, 404, 'Not found');
    } catch (err) {
      if (res.destroyed) return;
      if (err?.status === 413) {
        return sendJson(res, 413, { error: err.message }, { Connection: 'close' });
      }
      return sendError(res, 500, err?.message || 'Internal Server Error');
    }
  });

  server.requestTimeout = 0;

  return {
    server,
    db,
    r2,
    hub,
    close: async () => {
      hub.stopBackgroundPoller();
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      await new Promise((resolve) => server.close(resolve));
      try { await db.close(); } catch {}
    },
  };
}

// Start server when run directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isMain) {
  const port = Number(process.env.PORT || 3456);
  const { server } = await createApp({ port });
  server.listen(port, () => {
    console.log(`\n  KickBlerp Studio is running!`);
    console.log(`  Dashboard:       http://localhost:${port}`);
    console.log(`  Kick Webhook:    http://localhost:${port}/api/webhooks/kick\n`);
  });
}
