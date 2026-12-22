import { delegateRoute, moderatorBootstrap, DELEGATE_SESSION_SECONDS, DELEGATE_UPLOAD_BYTES } from './src/delegates.mjs';
import { createMediaCleanup } from './src/media-cleanup.mjs';
import { createClips } from './src/clips.mjs';
import http from 'node:http';
import { isIP } from 'node:net';
import crypto from 'node:crypto';
import {socialService} from './src/social.mjs';
import {engagementService,engagementTypes} from './src/engagement.mjs';
import {createHijack} from './src/hijack.mjs';
import {createStreamContext} from './src/stream-context.mjs';
import {createStreamMarkers,lookupKickLive} from './src/stream-markers.mjs';
import {createStreamFun} from './src/stream-fun.mjs';
import {createBotTimers} from './src/bot-timers.mjs';
import {createBotChatGuard,timedChatText,prepareManualChat,chatPreference,viewerName} from './src/bot-chat.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createDatabase } from './src/db.mjs';
import { parseMultipart } from './src/multipart.mjs';
import {isClaimNotice} from './src/claim-notice.mjs';
import { createClaimPause, claimStatus, inspectClaims, kickClaimError, claimMessages, validateClaimMessages } from './src/claim-pause.mjs';
import { createHappyHour, hourStatus } from './src/happy-hour.mjs';
import { createAlertHub } from './src/queue.mjs';
import { buildOverlayVersion } from './src/overlay-version.mjs';
import {rewardSize,validRewardSize,validOpacity,opacityFields,overlayAppearance} from './src/reward-size.mjs';
import { createR2Client } from './src/r2.mjs';
import { keyedDigest, randomToken, tokenVault } from './src/auth-crypto.mjs';
import { createAccountRoutes, createGoogleAuth, createMailer } from './src/account-routes.mjs';
import { renderAccountPage } from './src/account-page.mjs';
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
  KICK_DEFAULT_SCOPES,
  announceClaims,
  testKickBot,
  sendBotMessage,
  confirmKickClip,
  checkChatPermission,
  hasChatWrite,
  rejectKickRedemption,
  revokeKickToken,
  subscribeKickEvents,
  ensureEngagementEvents,
  updateKickReward,
  verifyKickWebhookSignature,
} from './src/kick-api.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopRelease = {"sha256":"8974b874032dfd1f5b79e49a68594c522ce0d77251761c17405b301873450b7c","download":"https://kickblerp.onrender.com/downloads/KickBlerp-Setup.exe","version":"2.0.6","signature":"P0evbVy1jzdLKWVB9/zT/8SDR1jrQxj5TIyFRQb1/INLVmfy2pjCpMNnKnRCGnVGCK0pL0zQvSi6KK2KC4BLoGFDAGDr7xHOe7nMEyJaNj12VbhAdtwxJVy20W+go2t9vwBXX3PvhhW6m/qdJj1cSQwO0vbx3bQ740eVPjMjBS865bLNzBQfl85siEhXT/5yIywsBfeleFAyXW78SATMKV/oGssKvKvb5DTRDVWqrAWcSBOBoGs4vUvJlE5QsRn1efYT4c/6+ROamqgj3hClKheYDlw1demF0qLWn629ui4f7a9lk1wirCEafkkTKHq346r8VfmMAZK0rr3o76Rr+7wvo0ay8l/Jfwvluc+Wb2oC7ch4ge4VJYX/ZX+0+ZBMWAwQM+aTaaUnNOSGcZg/SjjLTZL4yxE4X0KYTxI+t0twm9dfzvbUqfeqOmLAUX3t3d46TSGs350X7S1YuAoZQ9QOmV75zyyoxCPqMqtMYkrO3vZpe0i38Gg9bkiBXsnW"};
function serveDesktopUpdate(res) {
  const file = path.join(__dirname, 'desktop', 'KickBlerp.exe');
  const size = fs.statSync(file,{throwIfNoEntry:false})?.size;
  if (size !== 250880) { res.writeHead(503); return res.end('Desktop update unavailable'); }
  res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':size,
    'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  return fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);
}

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
const ALLOWED_IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.mp4', '.webm']);
const VIDEO_MEDIA_MIME = { '.mp4': 'video/mp4', '.webm': 'video/webm' };

export async function createApp({
  dataDir = process.env.DATA_DIR || path.join(__dirname, 'data'),
  publicDir = path.join(__dirname, 'public'),
  port = Number(process.env.PORT || 3456),
  enablePoller = true,
  r2Config = undefined,
  modPasscode = process.env.MOD_PASSCODE || '',
  tursoUrl = undefined,
  tursoAuthToken = undefined,
  accountConfig = {},
  kickOAuth = { exchangeKickCode, fetchKickUserAndChannel, revokeKickToken, subscribeKickEvents },
  gifFetcher = null,
} = {}) {
  const overlayBuild = buildOverlayVersion(publicDir);
  const audioDir = path.join(dataDir, 'builtin-audio');
  const uploadsDir = path.join(dataDir, 'uploads');
  const production = process.env.NODE_ENV === 'production' || process.env.RENDER === 'true';
  const trustProxy = process.env.TRUST_PROXY === '1' || process.env.RENDER === 'true';
  const configuredBase = process.env.PUBLIC_BASE_URL ? new URL(process.env.PUBLIC_BASE_URL) : null;
  const resolvedPasscode = String(modPasscode || '').trim();
  const requireModLogin = process.env.REQUIRE_MOD_LOGIN === '1';
  const allowAccounts = process.env.ALLOW_ACCOUNTS !== '0';
  const allowRemoteDashboard = process.env.ALLOW_REMOTE_DASHBOARD === '1' || Boolean(resolvedPasscode) || allowAccounts;
  const mailer = accountConfig.mailer ?? createMailer({
    apiKey: process.env.RESEND_API_KEY, brevoApiKey: process.env.BREVO_API_KEY, from: process.env.EMAIL_FROM,
  });
  const sessionSecret = process.env.SESSION_SECRET;
  const keyFromEnv = process.env.TOKEN_ENCRYPTION_KEY;
  if (production && (configuredBase?.protocol !== 'https:' || !sessionSecret || sessionSecret.length < 32 ||
      !keyFromEnv || (allowAccounts && (!process.env.OTP_SECRET || process.env.OTP_SECRET.length < 32 || !mailer)))) {
    throw new Error('Production requires HTTPS PUBLIC_BASE_URL, SESSION_SECRET, TOKEN_ENCRYPTION_KEY, and email/OTP configuration for accounts.');
  }
  // Local installations need a stable key across restarts to read their existing Kick connections.
  fs.mkdirSync(dataDir, { recursive: true });
  const keyPath = path.join(dataDir, '.kick-token-key');
  if (!keyFromEnv && !fs.existsSync(keyPath)) {
    try { fs.writeFileSync(keyPath, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const vault = tokenVault(keyFromEnv || fs.readFileSync(keyPath, 'utf8').trim());
  const modCookieSecret = sessionSecret || randomToken();
  const db = await createDatabase({ dataDir, audioDir, uploadsDir, tursoUrl, tursoAuthToken, vault });
  const r2 = createR2Client(r2Config);
  const google = accountConfig.google ?? createGoogleAuth({
    clientId: process.env.GOOGLE_CLIENT_ID,
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    redirectUri: callbackUri(process.env.GOOGLE_REDIRECT_URI, configuredBase?.origin || `http://localhost:${port}`, '/api/auth/google/callback'),
  });

  function requestIsHttps(req) {
    return Boolean(req?.socket?.encrypted || (trustProxy && req?.headers?.['x-forwarded-proto']?.split(',').at(-1).trim() === 'https'));
  }

  function callbackUri(override, base, route) {
    const expected = new URL(route, base);
    if (!override) return expected.href;
    const candidate = new URL(override);
    if (candidate.origin !== expected.origin || candidate.pathname !== route || candidate.search || candidate.hash ||
        candidate.username || candidate.password) throw new Error('OAuth callback must be on the application origin and use the designated callback path.');
    return candidate.href;
  }

  async function getKickConfig(req) {
    const localBase = `${requestIsHttps(req) ? 'https' : 'http'}://${req?.headers?.host || `localhost:${port}`}`;
    const publicBaseUrl = configuredBase?.origin || (!production && await db.getSetting('publicBaseUrl')) || localBase;
    const clientId = process.env.KICK_CLIENT_ID || (!production && await db.getSetting('kickClientId')) || '';
    const clientSecret = process.env.KICK_CLIENT_SECRET || (!production && await db.getKickClientSecret()) || '';
    const redirectUri = callbackUri(process.env.KICK_REDIRECT_URI || (!production && await db.getSetting('kickRedirectUri')), publicBaseUrl, '/api/auth/kick/callback');
    return { clientId, clientSecret, redirectUri, publicBaseUrl };
  }

  function safeHttpsGifUrl(raw) {
    const s = String(raw || '').trim();
    return /^https:\/\//i.test(s) ? s : '';
  }

  async function resolveGifConfig(reqUser = null) {
    const envGiphy = String(process.env.GIPHY_API_KEY || '').trim();
    const envKlipy = String(process.env.KLIPY_API_KEY || '').trim();
    const envLocked = Boolean(envGiphy || envKlipy);
    if (envGiphy) return { provider: 'giphy', apiKey: envGiphy, envLocked };
    if (envKlipy) return { provider: 'klipy', apiKey: envKlipy, envLocked };
    if (reqUser?.id) {
      const userRaw = await db.getSetting(`gifConfig:user:${reqUser.id}`);
      if (userRaw) {
        try {
          const parsed = JSON.parse(userRaw);
          const uProv = String(parsed?.provider || '').trim().toLowerCase();
          const uKey = String(parsed?.apiKey || '').trim();
          if ((uProv === 'giphy' || uProv === 'klipy') && uKey) {
            return { provider: uProv, apiKey: uKey, envLocked: false };
          }
        } catch {}
      }
    }
    const savedProvider = String((await db.getSetting('gifProvider')) || '').trim().toLowerCase();
    const dbGiphy = String((await db.getSetting('giphyApiKey')) || '').trim();
    const dbKlipy = String((await db.getSetting('klipyApiKey')) || '').trim();
    if (savedProvider === 'klipy' && dbKlipy) return { provider: 'klipy', apiKey: dbKlipy, envLocked: false };
    if (dbGiphy) return { provider: 'giphy', apiKey: dbGiphy, envLocked: false };
    if (dbKlipy) return { provider: 'klipy', apiKey: dbKlipy, envLocked: false };
    return { provider: null, apiKey: '', envLocked: false };
  }

  async function searchExternalGifs({ query = '', limit = 18, reqUser = null } = {}) {
    const cfg = await resolveGifConfig(reqUser);
    if (!cfg.provider || !cfg.apiKey) {
      return { configured: false, provider: null, envLocked: cfg.envLocked, items: [] };
    }
    const cleanQ = String(query || '').trim().slice(0, 100);
    const count = Math.max(1, Math.min(24, Math.round(Number(limit || 18))));

    if (typeof gifFetcher === 'function') {
      const customItems = await gifFetcher({ provider: cfg.provider, apiKey: cfg.apiKey, query: cleanQ, limit: count });
      return {
        configured: true,
        provider: cfg.provider,
        envLocked: cfg.envLocked,
        items: Array.isArray(customItems) ? customItems : [],
      };
    }

    let endpoint = '';
    if (cfg.provider === 'giphy') {
      endpoint = cleanQ
        ? `https://api.giphy.com/v1/gifs/search?api_key=${encodeURIComponent(cfg.apiKey)}&q=${encodeURIComponent(cleanQ)}&limit=${count}&rating=pg-13&lang=en`
        : `https://api.giphy.com/v1/gifs/trending?api_key=${encodeURIComponent(cfg.apiKey)}&limit=${count}&rating=pg-13`;
    } else if (cfg.provider === 'klipy') {
      endpoint = cleanQ
        ? `https://api.klipy.com/api/v1/${encodeURIComponent(cfg.apiKey)}/gifs/search?q=${encodeURIComponent(cleanQ)}&per_page=${count}&content_filter=medium`
        : `https://api.klipy.com/api/v1/${encodeURIComponent(cfg.apiKey)}/gifs/trending?per_page=${count}&content_filter=medium`;
    }

    const res = await fetch(endpoint, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const err = new Error(`GIF provider returned HTTP ${res.status}. Verify your ${cfg.provider.toUpperCase()} API key.`);
      err.status = res.status === 401 || res.status === 403 ? 401 : 502;
      throw err;
    }
    const payload = await res.json();
    const rawList = cfg.provider === 'giphy'
      ? (Array.isArray(payload?.data) ? payload.data : [])
      : (Array.isArray(payload?.data?.data) ? payload.data.data : (Array.isArray(payload?.data) ? payload.data : []));

    const items = rawList.map((entry) => {
      if (cfg.provider === 'giphy') {
        const imgs = entry?.images || {};
        const previewUrl = safeHttpsGifUrl(imgs.fixed_width_small?.url || imgs.fixed_width?.url || imgs.downsized_medium?.url || imgs.original?.url);
        const gifUrl = safeHttpsGifUrl(imgs.downsized_medium?.url || imgs.downsized?.url || imgs.fixed_height?.url || imgs.original?.url || previewUrl);
        return previewUrl && gifUrl ? {
          id: String(entry.id || gifUrl),
          title: String(entry.title || 'GIF').slice(0, 80),
          previewUrl,
          gifUrl,
        } : null;
      }
      const f = entry?.file || {};
      const previewUrl = safeHttpsGifUrl(f.sm?.gif?.url || f.xs?.gif?.url || f.md?.gif?.url || f.hd?.gif?.url);
      const gifUrl = safeHttpsGifUrl(f.md?.gif?.url || f.hd?.gif?.url || f.sm?.gif?.url || previewUrl);
      return previewUrl && gifUrl ? {
        id: String(entry.id || entry.slug || gifUrl),
        title: String(entry.title || entry.slug || 'GIF').slice(0, 80),
        previewUrl,
        gifUrl,
      } : null;
    }).filter(Boolean);

    return { configured: true, provider: cfg.provider, envLocked: cfg.envLocked, items };
  }

  const hub = createAlertHub(db, () => getKickConfig(null), overlayBuild.version);
  const social = socialService(db,hub);
  const engagement=engagementService(db,hub);
  const hijack=createHijack(db,hub),cinematic=createHijack(db,hub,'cinematic'),streamContext=createStreamContext(db,hub);
  const streamFun=createStreamFun(hub);
  const streamMarkers=createStreamMarkers(db,async s=>{
    const token=await getValidStreamerToken(db,s,await getKickConfig(null));
    return lookupKickLive(s.kick_user_id,token);
  });
  const botChatGuard=createBotChatGuard();
  const sendTrackedBot=async (s,message,reply,liveOnly=false)=>{
    const token=await getValidStreamerToken(db,s,await getKickConfig(null));
    if(!hasChatWrite(s)&&await checkChatPermission(token).catch(()=>false)!==true)throw Error('Reconnect Kick with chat permission');
    if (liveOnly) {
      // Verify the exact broadcaster immediately before a scheduled message.
      // Fail closed on offline, unknown status, or API failure.
      const url = new URL('https://api.kick.com/public/v1/channels');
      url.searchParams.set('broadcaster_user_id', String(s.user_id));
      const response = await fetch(url, {
        headers: { Authorization: 'Bearer '+token, Accept: 'application/json' },
        signal: AbortSignal.timeout(8000), redirect: 'error'
      });
      if (!response.ok) throw Error('Kick live status unavailable');
      const payload = await response.json();
      const channel = Array.isArray(payload?.data) && payload.data.find(c => String(c?.broadcaster_user_id) === String(s.user_id));
      if (channel?.stream?.is_live !== true) throw Error('Channel offline or live status unknown');
    }
    return botChatGuard.send(s,message,()=>sendBotMessage(token,message,reply));
  };
  const botTimers = createBotTimers(db,async(s,message)=>{
    const mentions=[...new Set((message.match(/@[a-z0-9_-]{1,40}/gi)||[]).map(x=>x.slice(1).toLowerCase()))];
    if(mentions.length>5)throw Error('Too many mentions');
    for(const name of mentions)if(await db.isBotChatOptedOut(null,name))throw Error('Viewer opted out');
    return sendTrackedBot(s,timedChatText(message),undefined,true);
  });
  const socialTimer=setInterval(()=>social.tick(),1000);
  socialTimer.unref();
  let botTimer;
  if(enablePoller){
    const check=()=>botTimers.tick().catch(()=>console.warn('Bot timer check will retry'));
    botTimer=setInterval(check,15000);botTimer.unref();
    check();
  }
  const claims = createClaimPause(db, async s => {
    const token = await getValidStreamerToken(db, s, await getKickConfig(null));
    return {
      list: () => getKickRewards(token),
      createNotice: reward => createKickReward(token,reward),
      update: (id, patch) => updateKickReward(token, id, patch),
      announce: async message => {
        if (!hasChatWrite(s)) {
          const permission = await checkChatPermission(token).catch(() => null);
          if (permission === false) throw Object.assign(Error('Missing permission'),{code:'NO_CHAT_WRITE'});
        }
        // Kick enforces chat:write even if introspection is temporarily unavailable.
        return botChatGuard.send(s,message,()=>announceClaims(token,message));
      },
    };
  });
  const hours = createHappyHour(db, async s => {
    if (!s?.access_token || s.kick_reconnect) throw Error('Reconnect Kick');
    const token = await getValidStreamerToken(db, s, await getKickConfig(null));
    return {
      list: () => getKickRewards(token),
      price: (id, cost) => updateKickReward(token, id, { cost }),
    };
  });
  let hourTimer;
  if (enablePoller) {
    const checkHours = () => hours.tick().catch(() => console.warn('Happy Hour check will retry'));
    hourTimer = setInterval(checkHours, 10000);
    hourTimer.unref();
    checkHours();
    hub.startBackgroundPoller(8000);
    if (production && configuredBase?.protocol === 'https:') hub.repairRewardSubscriptions().catch(()=>console.warn('[kick] reward webhook verification unavailable'));
  }

  async function getHasAnyUsers() {
    return (await db.countUsers()) > 0;
  }
  function parseCookies(req) {
    const raw = req.headers.cookie || '';
    const out = Object.create(null);
    for (const pair of raw.split(';')) {
      const idx = pair.indexOf('=');
      if (idx === -1) continue;
      const name = pair.slice(0, idx).trim();
      if (production && !name.startsWith('__Host-')) continue;
      const k = production ? name.slice('__Host-'.length) : name;
      const v = pair.slice(idx + 1).trim();
      try { out[k] = decodeURIComponent(v); } catch { /* ignore malformed cookies */ }
    }
    return out;
  }

  function moderatorSessionId(token) {
    return keyedDigest(modCookieSecret, 'moderator', resolvedPasscode, token);
  }

  function safeEqualStrings(a, b) {
    const ha = crypto.createHash('sha256').update(String(a)).digest();
    const hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
  }

  async function hasValidModCookie(req) {
    const token = parseCookies(req).kb_mod || '';
    if (!resolvedPasscode || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
    return Boolean(await db.auth.getModeratorSession(moderatorSessionId(token), Date.now()));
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
    return (await db.getUserSession(parseCookies(req).kb_user))?.user || null;
  }

  function authCookie(req, name, value, maxAge) {
    const domainBoundName = production ? '__Host-' + name : name;
    return `${domainBoundName}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${production || requestIsHttps(req) ? '; Secure' : ''}`;
  }

  function requestIp(req) {
    const forwarded = trustProxy ? req.headers['x-forwarded-for']?.split(',').at(-1).trim() : '';
    return isIP(forwarded) ? forwarded : req.socket.remoteAddress || 'unknown';
  }

  function redirect(res, location, cookies) {
    res.writeHead(303, {
      Location: location, 'Cache-Control': 'no-store', ...(cookies ? { 'Set-Cookie': cookies } : {}),
    });
    res.end();
  }

  function accountPage(res, route, googleEnabled = Boolean(google && allowAccounts), status) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(renderAccountPage(route, googleEnabled, status));
  }
  function landingPage(req, res) {
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    return serveFile(req, res, path.join(publicDir, 'landing.html'), 'no-store');
  }

  const accounts = createAccountRoutes({
    db, secret: process.env.OTP_SECRET || keyedDigest(modCookieSecret, 'account-otp'), mailer, google, allowAccounts,
    cookie: authCookie, parseCookies, reply: sendJson, redirect,
    readJson: (req) => {
      if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
        throw Object.assign(new Error('Expected JSON'), { status: 415 });
      }
      return readJsonBody(req, 8192);
    },
    page: accountPage, ip: requestIp, audit: accountConfig.audit, clock: accountConfig.clock,
  });
  async function isAuthorizedDashboard(req, reqUser, hasAnyUsers) {
    if (reqUser) return true;
    if (resolvedPasscode) {
      if (!production && isLocalRequest(req) && !requireModLogin && !hasAnyUsers) return true;
      if (!production || !allowAccounts) return hasValidModCookie(req);
    }
    if (production || !isLocalRequest(req)) return false;
    if (requireModLogin || hasAnyUsers) return false;
    return true;
  }

  async function isOwnerUser(req, reqUser) {
    const ownerEmail = String(process.env.OWNER_EMAIL || '').trim().toLowerCase();
    if (ownerEmail) {
      return Boolean(reqUser && reqUser.email.toLowerCase() === ownerEmail);
    }
    if (production) return false;
    if (!reqUser) return isLocalRequest(req);
    const first = await db.getFirstUser();
    return Boolean(first && first.id === reqUser.id);
  }

  async function getCurrentStreamer(req, reqUser = null) {
    if (req.delegateStreamer) return req.delegateStreamer;
    if (reqUser) {
      if (reqUser.active_streamer_id) {
        const active = await db.getStreamerByIdForUser(reqUser.active_streamer_id, reqUser.id);
        if (active) return active;
      }
      const owned = await db.listStreamersForUser(reqUser.id);
      if (owned.length > 0) return owned[0];
      return db.ensureUserStudio(reqUser);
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

  const VALID_OVERLAY_POSITIONS = new Set([
    'inherit', 'bottom-left', 'bottom-right', 'bottom-center',
    'top-left', 'top-right', 'top-center', 'center', 'fullscreen',
  ]);
  const DEFAULT_OVERLAY_POSITIONS = new Set([
    'top-center', 'bottom-left', 'bottom-right', 'bottom-center',
    'top-left', 'top-right', 'center',
  ]);
  const cleanOverlayPos = (val) => (VALID_OVERLAY_POSITIONS.has(String(val || '').trim()) ? String(val).trim() : 'inherit');
  const cleanDefaultOverlayPos = (val) => (DEFAULT_OVERLAY_POSITIONS.has(String(val || '').trim()) ? String(val).trim() : 'top-center');

  async function persistUploadedImage(imageFile, delegated = false) {
    if (!imageFile || !imageFile.data?.length) return '';
    const imgExt = path.extname(imageFile.filename || '').toLowerCase();
    if (!ALLOWED_IMAGE_EXT.has(imgExt) || (delegated && imgExt === '.svg')) return '';
    const imgFilename = `${crypto.randomUUID()}${imgExt}`;
    const imgMime = VIDEO_MEDIA_MIME[imgExt] || (delegated ? MIME_TYPES[imgExt] : imageFile.contentType || MIME_TYPES[imgExt]) || 'application/octet-stream';
    if (r2.enabled) {
      const r2ImgKey = `uploads/${imgFilename}`;
      const imgUp = await r2.putObject(r2ImgKey, imageFile.data, imgMime);
      if (imageFile.data.length <= MAX_MEDIA_CACHE_ITEM_BYTES) {
        setCachedMedia(r2ImgKey, Buffer.from(imageFile.data), imgMime);
      }
      return imgUp.url;
    }
    fs.writeFileSync(path.join(uploadsDir, imgFilename), imageFile.data);
    return `/media/uploads/${imgFilename}`;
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

  async function readJsonBody(req, limit = 2 * 1024 * 1024) {
    if (req.delegateStreamer && limit === 2 * 1024 * 1024) limit = 16384;
    const buf = await readBodyBuffer(req, limit);
    if (!buf.length) return {};
    try {
      const payload = JSON.parse(buf.toString('utf8'));
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Expected a JSON object');
      return payload;
    } catch {
      throw Object.assign(new Error('Invalid JSON body'), { status: 400 });
    }
  }

  const OVERLAY_CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'ngrok-skip-browser-warning, Range, Content-Type',
    'Access-Control-Max-Age': '86400',
  };

  function buildLocalObsHtml(baseUrl, overlayKey) {
    const safeConfig = JSON.stringify({
      baseUrl: String(baseUrl || '').replace(/\/+$/, ''),
      overlayKey: String(overlayKey || ''),
      ngrokHeaders: { 'ngrok-skip-browser-warning': 'true' },
      // New local files can switch to the hosted overlay after a version change.
      autoUpdateUrl: production && configuredBase?.protocol === 'https:'
        ? new URL('/overlay/' + encodeURIComponent(overlayKey), configuredBase).href : '',
    }).replace(/</g, '\\u003c');
    const html = overlayBuild.template;
    const js = ['social.js','overlay.js'].map(name=>fs.readFileSync(path.join(publicDir,name),'utf8')).join('\n').replace(/<\/script>/gi, '<\\/script>');
    const inlineScripts = `<script>window.__KB_OBS_CONFIG = ${safeConfig};</script>\n  <script>\n${js}\n  </script>`;
    return html.replace('<script src="/social.js"></script>', '').replace('<script src="/overlay.js"></script>', () => inlineScripts);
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

  const MAX_MEDIA_CACHE_TOTAL_BYTES = 48 * 1024 * 1024;
  const MAX_MEDIA_CACHE_ITEM_BYTES = 4 * 1024 * 1024;
  const mediaCache = new Map();
  const mediaInFlight = new Map();
  let mediaCacheBytes = 0;

  function getCachedMedia(key) {
    const entry = mediaCache.get(key);
    if (!entry) return null;
    mediaCache.delete(key);
    mediaCache.set(key, entry);
    return entry;
  }

  function setCachedMedia(key, buffer, contentType) {
    if (!buffer || !buffer.length || buffer.length > MAX_MEDIA_CACHE_ITEM_BYTES) return;
    if (mediaCache.has(key)) {
      mediaCacheBytes -= mediaCache.get(key).size;
      mediaCache.delete(key);
    }
    while (mediaCache.size > 0 && mediaCacheBytes + buffer.length > MAX_MEDIA_CACHE_TOTAL_BYTES) {
      const oldestKey = mediaCache.keys().next().value;
      const oldest = mediaCache.get(oldestKey);
      mediaCache.delete(oldestKey);
      if (oldest) mediaCacheBytes -= oldest.size;
    }
    mediaCache.set(key, { buffer, contentType, size: buffer.length });
    mediaCacheBytes += buffer.length;
  }

  function deleteCachedMedia(key) {
    if (!key) return;
    const entry = mediaCache.get(key);
    if (!entry) return;
    mediaCache.delete(key);
    mediaCacheBytes -= entry.size;
  }

  const cleanup = createMediaCleanup(db,r2,deleteCachedMedia);
  function serveBufferWithRange(req, res, buffer, contentType, cacheControl, extraHeaders = {}) {
    const range = req.headers.range;
    if (range) {
      const match = /bytes=(\d+)-(\d*)/.exec(range);
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Math.min(Number(match[2]), buffer.length - 1) : buffer.length - 1;
        if (start <= end && start < buffer.length) {
          res.writeHead(206, {
            'Content-Range': `bytes ${start}-${end}/${buffer.length}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': end - start + 1,
            'Content-Type': contentType,
            'Cache-Control': cacheControl,
            ...extraHeaders,
          });
          res.end(req.method === 'HEAD' ? undefined : buffer.subarray(start, end + 1));
          return;
        }
      }
    }
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': buffer.length,
      'Accept-Ranges': 'bytes',
      'Cache-Control': cacheControl,
      ...extraHeaders,
    });
    res.end(req.method === 'HEAD' ? undefined : buffer);
  }

  async function fetchAndCacheR2Object(key) {
    const cached = getCachedMedia(key);
    if (cached) return { status: 200, cached };
    if (mediaInFlight.has(key)) return mediaInFlight.get(key);

    const pending = (async () => {
      try {
        const upstream = await r2.getObject(key, '');
        if (!upstream.ok) {
          return { status: upstream.status };
        }
        const contentType = upstream.headers.get('content-type') || MIME_TYPES[path.extname(key).toLowerCase()] || 'application/octet-stream';
        const cacheControl = upstream.headers.get('cache-control') || 'public, max-age=31536000, immutable';
        const contentLen = Number(upstream.headers.get('content-length') || 0);
        if (contentLen > MAX_MEDIA_CACHE_ITEM_BYTES) {
          return { status: upstream.status, tooLarge: true, upstream, contentType, cacheControl };
        }
        const buffer = Buffer.from(await upstream.arrayBuffer());
        if (buffer.length <= MAX_MEDIA_CACHE_ITEM_BYTES) {
          setCachedMedia(key, buffer, contentType);
        }
        return { status: 200, cached: { buffer, contentType }, cacheControl };
      } finally {
        mediaInFlight.delete(key);
      }
    })();
    mediaInFlight.set(key, pending);
    return pending;
  }

  async function serveR2Media(req, res, pathname) {
    if (!r2.enabled) return sendError(res, 404, 'Cloud storage not configured');
    const key = decodeURIComponent(pathname.slice('/media/r2/'.length)).replace(/^\/+/, '');
    if (!key || key.includes('..')) return sendError(res, 403, 'Forbidden');

    const cached = getCachedMedia(key);
    if (cached) {
      return serveBufferWithRange(req, res, cached.buffer, cached.contentType, 'public, max-age=31536000, immutable', OVERLAY_CORS_HEADERS);
    }

    // Let OBS start native audio from a range response while the rest is downloading.
    const streamAudio = req.headers.range && /\.(mp3|m4a|aac|wav|ogg|opus|flac)$/i.test(key);
    const result = streamAudio ? { tooLarge: true, contentType: MIME_TYPES[path.extname(key).toLowerCase()] }
      : await fetchAndCacheR2Object(key);
    if (result?.cached) {
      return serveBufferWithRange(req, res, result.cached.buffer, result.cached.contentType, result.cacheControl || 'public, max-age=31536000, immutable', OVERLAY_CORS_HEADERS);
    }
    if (result?.tooLarge) {
      let upstream = result.upstream;
      if (req.headers.range || !upstream) {
        if (upstream?.body) await upstream.body.cancel().catch(() => {});
        upstream = await r2.getObject(key, req.headers.range || '');
      }
      if (!upstream.ok && upstream.status !== 206) {
        return sendError(res, upstream.status === 404 ? 404 : 502, 'Cloud media not found');
      }
      const headers = {
        'Content-Type': upstream.headers.get('content-type') || result.contentType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': upstream.headers.get('cache-control') || 'public, max-age=31536000, immutable',
        ...OVERLAY_CORS_HEADERS,
      };
      const len = upstream.headers.get('content-length');
      if (len) headers['Content-Length'] = len;
      const cRange = upstream.headers.get('content-range');
      if (cRange) headers['Content-Range'] = cRange;
      res.writeHead(upstream.status, headers);
      if (req.method === 'HEAD') return res.end();
      if (upstream.body) {
        Readable.fromWeb(upstream.body).pipe(res);
      } else {
        res.end(Buffer.from(await upstream.arrayBuffer()));
      }
      return;
    }
    return sendError(res, result?.status === 404 ? 404 : 502, 'Cloud media not found');
  }

  function safeResolve(baseDir, relPath) {
    try {
      const resolved = path.resolve(baseDir, decodeURIComponent(relPath).replace(/^\/+/, ''));
      const relative = path.relative(baseDir, resolved);
      return relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative) ? resolved : null;
    } catch {
      return null;
    }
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

  async function sanitizeStreamer(streamer, req, reqUser = null) {
    const cfg = await getKickConfig(req);
    const obsVersion = hub.getOverlayVersionStatus(streamer.id);

    return {
      id: streamer.id,
      kick_user_id: streamer.kick_user_id,
      username: streamer.username,
      slug: streamer.slug,
      avatar_url: streamer.avatar_url,
      overlay_key: streamer.overlay_key,
      overlay_url: `${cfg.publicBaseUrl}/overlay/${streamer.overlay_key}`,
      board_url: `${cfg.publicBaseUrl}/u/${streamer.slug}`,

      webhook_url: `${cfg.publicBaseUrl}/api/webhooks/kick`,
      master_volume: streamer.master_volume,
      claim_status: claimStatus(streamer),
      claim_messages: claimMessages(streamer),
      legacy_pause: Boolean(streamer.claim_pause && !JSON.parse(streamer.claim_pause).hidden),
      chat_write: hasChatWrite(streamer),
      happy_hour: hourStatus(streamer),
      global_cooldown_sec: streamer.global_cooldown_sec,
      reward_viewer_cooldown_sec: streamer.reward_viewer_cooldown_sec ?? 15,
      reward_queue_limit: streamer.reward_queue_limit ?? 0,
      queue_mode: streamer.queue_mode,
      alert_style: streamer.alert_style,
      default_overlay_position: cleanDefaultOverlayPos(streamer.default_overlay_position),
      sound_overlay_size: rewardSize(streamer.sound_overlay_size),
      gif_overlay_size: rewardSize(streamer.gif_overlay_size),
      ...overlayAppearance(streamer),
      auto_accept_redemptions: Boolean(streamer.auto_accept_redemptions),
      chat_commands_enabled: Boolean(streamer.chat_commands_enabled),
      combo_enabled: streamer.combo_enabled !== 0,
      combo_window_sec: streamer.combo_window_sec ?? 20,
      is_demo: Boolean(streamer.is_demo),
      kick_connected: Boolean(streamer.access_token && !streamer.is_demo && !streamer.kick_reconnect),
      kick_reconnect: Boolean(streamer.kick_reconnect),
      kick_linked_at: streamer.kick_linked_at,
      kick_synced_at: streamer.kick_synced_at,
      overlay_clients: obsVersion.connected,
      obs_version: obsVersion,
      queue_paused: hub.getQueueState(streamer.id).paused,
    };
  }

  const clips = createClips(db, modCookieSecret, sendJson, async (s,viewer,reply)=>{
    const token=await getValidStreamerToken(db,s,await getKickConfig(null));
    await confirmKickClip(token,viewer,reply);
  });
  const delegateAssets = new Set(['app.js','stream-markers.js','social.js','social.css','glass-studio.js','glass-studio.css','styles.css','delegate.css','delegate-login.js']);
  function validDelegateMedia(req,value){
    if(value==null||value==='')return true;
    if(typeof value!=='string'||value.length>2048)return false;
    const base=configuredBase?.origin||`${requestIsHttps(req)?'https':'http'}://${req.headers.host}`;
    try{
      const u=new URL(value,base);
      if(u.origin===base)return /^\/media\/(?:uploads|r2|builtin)\/[A-Za-z0-9_.%/-]+$/.test(u.pathname)&&!u.search&&!u.hash;
      return u.protocol==='https:'&&!u.username&&!u.password;
    }catch{return false}
  }
  let delegateUploadBusy = false;
  const delegateWrites = new Set();
  const dashboardCsp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' https: data: blob:; media-src 'self' https: http: blob:; frame-src 'none'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      let pathname = url.pathname;
      const markerReceipt=Date.now();
      const method = req.method.toUpperCase();
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
      if (production) res.setHeader('Strict-Transport-Security', 'max-age=31536000');

      // Public version metadata only. The desktop app never runs remote code.
      if (method === 'GET' && pathname === '/api/desktop/version') {
        res.setHeader('Cache-Control','no-store');
        return sendJson(res, 200, desktopRelease);
      }

      // Healthcheck
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          time: Date.now(),
          db: db.isCloud ? 'turso' : 'sqlite',
          storage: r2.enabled ? 'r2' : 'local',
        });
      }

      if (production && !requestIsHttps(req)) {
        if (method !== 'GET' && method !== 'HEAD') return sendError(res, 400, 'HTTPS is required.');
        return redirect(res, configuredBase.origin + pathname + url.search);
      }
      const queueAckRoute = /^\/api\/overlay\/[^/]+\/reward-ack$/.test(pathname);
      if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && pathname !== '/api/webhooks/kick' && !queueAckRoute) {
        const origin = req.headers.origin;
        const expected = configuredBase?.origin || `${requestIsHttps(req) ? 'https' : 'http'}://${req.headers.host}`;
        if (req.headers['sec-fetch-site'] === 'cross-site' || (origin && origin !== expected)) {
          return sendError(res, 403, 'Cross-origin requests are not permitted.');
        }
      }
      if (pathname.startsWith('/media/uploads/') || pathname.startsWith('/media/r2/')) {
        res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'");
      }

      // OBS acknowledgement is authenticated by both overlay key and live connection token.
      if (queueAckRoute && method === 'OPTIONS') {
        res.writeHead(204, OVERLAY_CORS_HEADERS);
        return res.end();
      }
      if (queueAckRoute && method === 'POST') {
        res.setHeader('Access-Control-Allow-Origin', '*');
        const body = await readJsonBody(req, 512);
        if (typeof body.token !== 'string' || body.token.length !== 36 || typeof body.id !== 'string' || !/^red-[0-9a-f-]{36}$/.test(body.id)) return sendError(res, 400, 'Invalid acknowledgement');
        const streamer = await db.getStreamerByOverlayKey(pathname.slice('/api/overlay/'.length, -'/reward-ack'.length));
        if (!streamer || !hub.acknowledgeReward(streamer.id, body.token, body.id)) return sendError(res, 404, 'Overlay connection not found');
        res.writeHead(204, OVERLAY_CORS_HEADERS);
        return res.end();
      }
      // Fast public routes that never need auth/user DB queries
      if (method === 'OPTIONS' && (pathname.startsWith('/media/') || (pathname.startsWith('/api/overlay/') && pathname.endsWith('/events')))) {
        res.writeHead(204, OVERLAY_CORS_HEADERS);
        return res.end();
      }
      if (method === 'GET' && ['/logo.svg', '/logo-red.svg', '/styles.css', '/landing.css', '/landing.js', '/auth.css', '/auth.js', '/overlay.js', '/social.js', '/board.js'].includes(pathname)) {
        const staticPath = safeResolve(publicDir, pathname.slice(1));
        if (staticPath && fs.existsSync(staticPath)) {
          return serveFile(req, res, staticPath, 'no-cache');
        }
      }
      if (method === 'GET' && pathname === '/showcase') {
        return landingPage(req, res);
      }
      if ((method === 'GET' || method === 'HEAD') && pathname.startsWith('/media/builtin/')) {
        const fp = safeResolve(audioDir, pathname.slice('/media/builtin/'.length));
        if (!fp) return sendError(res, 403, 'Forbidden');
        return serveFile(req, res, fp, 'public, max-age=3600', OVERLAY_CORS_HEADERS);
      }
      if ((method === 'GET' || method === 'HEAD') && pathname.startsWith('/media/r2/')) {
        return serveR2Media(req, res, pathname);
      }
      if ((method === 'GET' || method === 'HEAD') && pathname.startsWith('/media/uploads/')) {
        const fp = safeResolve(uploadsDir, pathname.slice('/media/uploads/'.length));
        if (!fp) return sendError(res, 403, 'Forbidden');
        return serveFile(req, res, fp, 'public, max-age=3600', OVERLAY_CORS_HEADERS);
      }

      // Scoped moderator sessions are separate from owner and legacy passcode sessions.
      if (method === 'GET' && pathname === '/mod') {
        res.setHeader('Content-Security-Policy', dashboardCsp);
        return serveFile(req,res,path.join(publicDir,'delegate-login.html'),'no-store');
      }
      if (method === 'GET' && pathname.startsWith('/mod/assets/')) {
        const asset=pathname.slice('/mod/assets/'.length);
        if(!delegateAssets.has(asset))return sendError(res,404,'Not found');
        return serveFile(req,res,path.join(publicDir,asset),'no-cache');
      }
      if (method === 'POST' && pathname === '/api/delegate/login') {
        const limited=await accounts.rate(req,'delegate-login:'+requestIp(req),10,600000);
        if(limited)return accounts.tooMany(res,limited);
        const body=await readJsonBody(req,1024);
        const token=await db.delegates.login(body.code);
        if(!token)return sendError(res,401,'Invalid or revoked moderator code.');
        return sendJson(res,200,{ok:true},{'Set-Cookie':authCookie(req,'kb_delegate',token,DELEGATE_SESSION_SECONDS)});
      }
      if(method==='POST'&&pathname==='/api/delegate/logout'){
        await db.delegates.logout(parseCookies(req).kb_delegate);
        return sendJson(res,200,{ok:true},{'Set-Cookie':authCookie(req,'kb_delegate','',0)});
      }
      if(method==='GET'&&pathname==='/mod/studio'){
        const grant=await db.delegates.session(parseCookies(req).kb_delegate);
        if(!grant)return redirect(res,'/mod');
        const html=fs.readFileSync(path.join(publicDir,'index.html'),'utf8')
          .replace('<body>','<body class="delegated-studio">')
          .replace('<title>KickBlerp — Unlimited Free Kick Sound Alerts & Channel Points</title>','<title>KickBlerp Moderator Studio</title>')
          .replace('<button type="button" data-mobile-tab="overlay"><span aria-hidden="true">▣</span>OBS</button>','<button type="button" data-mobile-tab="markers"><span aria-hidden="true">◇</span>Content</button>')
          .replace('</head>','<link rel="stylesheet" href="/mod/assets/delegate.css"></head>')
          .replace(/<script src="\/([^"?]+)(?:\?[^"]*)?"><\/script>/g,(tag,asset)=>delegateAssets.has(asset)?'<script src="/mod/assets/'+asset+'?v=delegate-1"></script>':'')
          .replace(/href="\/(social.css|glass-studio.css|styles.css)(?:\?[^"]*)?"/g,'href="/mod/assets/$1?v=delegate-1"');
        res.setHeader('Content-Security-Policy',dashboardCsp);
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
        return res.end(html);
      }
      if(pathname.startsWith('/api/delegate/')){
        const target=delegateRoute(pathname,method);
        if(!target)return sendError(res,403,'Moderator action is not permitted.');
        const grant=await db.delegates.session(parseCookies(req).kb_delegate);
        if(!grant)return sendJson(res,401,{error:'Moderator access expired or revoked.',authRequired:true});
        const streamer=await db.getStreamerByIdForUser(grant.streamer_id,grant.owner_id);
        if(!streamer||streamer.is_demo||String(streamer.kick_user_id)!==grant.kick_id)
          return sendError(res,403,'Channel is no longer available.');
        req.delegateStreamer=streamer;
        req.delegateGrant=grant;
        if(method!=='GET'){
          const writeKey=grant.streamer_id+':'+grant.slot;
          const limited=await accounts.rate(req,'delegate-write:'+writeKey,30,60000);
          if(limited)return accounts.tooMany(res,limited);
          const sensitiveRate=target==='/api/streamer/claim-pause'?[4,60000]:target==='/api/kick/sync-rewards'?[2,60000]:target==='/api/alerts/test'?[8,60000]:null;
          if(sensitiveRate){
            const limited=await accounts.rate(req,'delegate-action:'+streamer.id+':'+target,...sensitiveRate);
            if(limited)return accounts.tooMany(res,limited);
          }
          const upload=target==='/api/sounds/upload'||target==='/api/media/upload-image';
          if(delegateWrites.has(writeKey)||(upload&&delegateUploadBusy))
            return sendError(res,429,'Another moderator action is running. Try again shortly.');
          delegateWrites.add(writeKey);
          if(upload)delegateUploadBusy=true;
          // Release when the handler finishes, not on client disconnect while a write is ongoing.
          req.releaseDelegate=()=>{req.setTimeout(0);delegateWrites.delete(writeKey);if(upload)delegateUploadBusy=false;};
          req.setTimeout(30000,()=>req.destroy());
        }
        pathname=target;
      }

      const clipEndpoint = /^\/api\/clips\/(pair|listen|saved|update)\/(01|02)$/.exec(pathname);
      if (method === 'POST' && clipEndpoint) return await clips.agent(req,res,clipEndpoint[1],clipEndpoint[2],serveDesktopUpdate);
      const reqUser = req.delegateGrant ? null : await getAuthenticatedUser(req);
      if(pathname==='/api/team'){
        if(!reqUser)return sendError(res,401,'Sign in as the streamer.');
        const streamer=await getCurrentStreamer(req,reqUser);
        if(!streamer||streamer.is_demo||!streamer.kick_user_id||streamer.user_id!==reqUser.id)
          return sendError(res,403,'Select your own connected Kick channel.');
        if(method==='GET')return sendJson(res,200,{streamerId:streamer.id,moderators:await db.delegates.list(streamer.id,reqUser.id)});
        if(method!=='POST')return sendError(res,405,'Method not allowed.');
        const limited=await accounts.rate(req,'delegate-admin:'+reqUser.id,20,60000);
        if(limited)return accounts.tooMany(res,limited);
        const body=await readJsonBody(req,2048);
        if(body.streamerId!==streamer.id)return sendError(res,409,'Channel changed. Reopen moderator settings.');
        if(body.action==='add'){
          if(typeof body.name!=='string'||!body.name.trim()||body.name.trim().length>40)return sendError(res,400,'Enter a moderator name (1–40 characters).');
          const moderator=await db.delegates.add(streamer.id,reqUser.id,body.name);
          if(!moderator)return sendError(res,409,'Two moderators maximum. Revoke a slot first.');
          return sendJson(res,201,{moderator});
        }
        if(body.action==='revoke'&&[1,2].includes(body.slot)){
          await db.delegates.revoke(streamer.id,reqUser.id,body.slot);
          return sendJson(res,200,{ok:true});
        }
        return sendError(res,400,'Invalid moderator action.');
      }
      if (/^\/downloads\/KickBlerp-(?:PC-0[12]\.zip|Agent-0[12]\.exe)$/i.test(pathname)) {
        return sendError(res,410,'Legacy downloads retired. Download KickBlerp Desktop from OBS Settings → Auto Clips.');
      }
      if ((method === 'GET' || method === 'HEAD') && pathname === '/downloads/KickBlerp-Setup.exe') {
        if (!reqUser || !['01','02'].includes(await db.clipSlot(reqUser.id))) {
          return sendError(res,403,'Sign in with an assigned PC to download KickBlerp Desktop.');
        }
        const name = 'KickBlerp-Setup.exe';
        const file = path.join(__dirname, 'desktop', name);
        const size = fs.statSync(file,{throwIfNoEntry:false})?.size;
        if (size !== 113537024) return sendError(res,503,'Desktop installer unavailable');
        res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':size,
          'Content-Disposition':'attachment; filename="'+name+'"','Cache-Control':'private, no-store',
          'X-Content-Type-Options':'nosniff'});
        if(method==='HEAD') return res.end();
        return fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);
      }

      if (!req.delegateGrant && (await accounts.handle(req, res, url, reqUser)) !== false) return;
      const hasAnyUsers = !req.delegateGrant && !production && !reqUser && await getHasAnyUsers();
      // Moderator passcode login / logout (when MOD_PASSCODE is configured)
      if (method === 'POST' && pathname === '/api/auth/moderator') {
        if (!resolvedPasscode || (production && allowAccounts)) return sendError(res, 403, 'Moderator passcode sign-in is unavailable.');
        const limited = await accounts.rate(req, 'moderator:' + requestIp(req), 10);
        if (limited) return accounts.tooMany(res, limited);
        const body = await readJsonBody(req);
        const attempt = String(body.passcode || '');
        if (!attempt || !safeEqualStrings(attempt, resolvedPasscode)) {
          return sendError(res, 401, 'Incorrect moderator passcode');
        }
        const previous = parseCookies(req).kb_mod;
        if (previous) await db.auth.deleteModeratorSession(moderatorSessionId(previous));
        const token = randomToken();
        await db.auth.createModeratorSession(moderatorSessionId(token), Date.now() + 8 * 3600000);
        accounts.audit('login.moderator');
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': authCookie(req, 'kb_mod', token, 8 * 3600) });
      }

      if (method === 'POST' && pathname === '/api/auth/moderator/logout') {
        const previous = parseCookies(req).kb_mod;
        if (previous) await db.auth.deleteModeratorSession(moderatorSessionId(previous));
        return sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': authCookie(req, 'kb_mod', '', 0) }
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
        pathname === '/styles.css' ||
        pathname === '/landing.css' ||
        pathname === '/landing.js' ||
        pathname === '/showcase';

      if (!req.delegateGrant && !isPublicRemoteRoute && !(await isAuthorizedDashboard(req, reqUser, hasAnyUsers))) {
        if (!isLocalRequest(req) && !allowRemoteDashboard) {
          res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('KickBlerp Moderator Dashboard is local-only on the moderator PC.');
        }
        if (pathname.startsWith('/api/')) {
          return sendJson(res, 401, { error: 'Account login required', authRequired: true });
        }
        if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
          if (!resolvedPasscode || (production && allowAccounts)) return landingPage(req, res);
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
          return res.end(buildModLoginHtml());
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

      // OBS Overlay & Public Viewer Soundboard pages
      if (method === 'GET' && pathname.startsWith('/overlay/')) {
        res.writeHead(200, {'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Length':Buffer.byteLength(overlayBuild.html)});
        return res.end(overlayBuild.html);
      }
      if (method === 'GET' && pathname.startsWith('/u/')) {
        res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' https: data:; media-src 'self' https: http:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'");
        return serveFile(req, res, path.join(publicDir, 'board.html'), 'no-store');
      }

      if (method === 'POST' && pathname === '/api/clips/manage') {
        return await clips.manage(req,res,reqUser,await readJsonBody(req,2048));
      }
      // Current session / bootstrap state
      if (method === 'GET' && pathname === '/api/me') {
        const streamer = await getCurrentStreamer(req, reqUser);
        if(req.delegateGrant)return sendJson(res,200,moderatorBootstrap(streamer,req.delegateGrant.name,
          claimStatus(streamer),Boolean(streamer.claim_pause&&!JSON.parse(streamer.claim_pause).hidden),hasChatWrite(streamer),hourStatus(streamer)));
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
        // The owner can monitor the two existing paired PC accounts, without exposing tokens or URLs.
        const pairedObs = ownerFlag ? (await db.listPairedObsChannels()).map(c=>({
          username:c.username, slot:c.slot, version:hub.getOverlayVersionStatus(c.id),
        })) : [];
        return sendJson(res, 200, {
          pairedObs,
          clipSlot: reqUser ? await db.clipSlot(reqUser.id) : null,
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
          googleLinkAvailable: Boolean(reqUser && google && !(await db.auth.hasGoogle(reqUser.id))),
          channels: channels.map((c) => ({
            id: c.id,
            username: c.username,
            slug: c.slug,
            kick_connected: Boolean(c.access_token && !c.is_demo && !c.kick_reconnect),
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
            envLocked: production || Boolean(process.env.KICK_CLIENT_ID),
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
        if (production || process.env.KICK_CLIENT_ID) {
          return sendError(res, 400, 'Kick credentials are locked by environment variables (.env).');
        }
        if (body.clientId !== undefined) await db.setSetting('kickClientId', String(body.clientId).trim());
        if (body.clientSecret !== undefined && body.clientSecret !== '') {
          await db.setKickClientSecret(String(body.clientSecret).trim());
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

      if (method === 'POST' && pathname === '/api/settings/gifs') {
        const isOwner = await isOwnerUser(req, reqUser);
        if (!reqUser && !isOwner) {
          return sendError(res, 403, 'Sign in to save a GIF API key.');
        }
        if (process.env.GIPHY_API_KEY || process.env.KLIPY_API_KEY) {
          return sendError(res, 400, 'GIF API key is locked by Render environment variables.');
        }
        const body = await readJsonBody(req);
        const provider = String(body.provider || 'giphy').trim().toLowerCase();
        if (provider !== 'giphy' && provider !== 'klipy') {
          return sendError(res, 400, 'Supported GIF providers are giphy and klipy.');
        }
        const apiKey = String(body.apiKey || '').trim();
        if (apiKey && (apiKey.length < 8 || apiKey.length > 200 || /\s/.test(apiKey))) {
          return sendError(res, 400, 'Please enter a valid GIF API key.');
        }
        if (reqUser?.id) {
          await db.setSetting(`gifConfig:user:${reqUser.id}`, apiKey ? JSON.stringify({ provider, apiKey }) : '');
        }
        if (isOwner) {
          await db.setSetting(provider === 'klipy' ? 'klipyApiKey' : 'giphyApiKey', apiKey);
          if (apiKey) await db.setSetting('gifProvider', provider);
        }
        const cfg = await resolveGifConfig(reqUser);
        return sendJson(res, 200, {
          ok: true,
          configured: Boolean(cfg.provider),
          provider: cfg.provider,
          envLocked: cfg.envLocked,
          canConfigure: !cfg.envLocked,
        });
      }

      // Kick authorization belongs to the verified dashboard session that initiated it.
      if (method === 'GET' && pathname === '/api/auth/kick/login') {
        return sendError(res, 410, 'Open your dashboard and choose Link Kick Account.');
      }

      if (method === 'POST' && pathname === '/api/auth/kick/start') {
        if (!reqUser) return sendError(res, 401, 'Sign in to link your Kick account.');
        const limited = await accounts.rate(req, 'kick:start:' + reqUser.id, 10);
        if (limited) return accounts.tooMany(res, limited);
        const cfg = await getKickConfig(req);
        if (!cfg.clientId || !cfg.clientSecret) return sendError(res, 503, 'Kick integration is currently unavailable.');
        const body = await readJsonBody(req, 8192);
        let targetId = '';
        if (body.streamerId) {
          const target = await db.getStreamerByIdForUser(String(body.streamerId), reqUser.id);
          if (!target?.kick_user_id) return sendError(res, 404, 'Kick connection not found.');
          targetId = target.kick_user_id;
        }
        const { verifier, challenge, state } = createPkcePair();
        const browser = randomToken();
        await db.auth.saveOAuth('kick', state, browser, parseCookies(req).kb_user, verifier, '', Date.now(), targetId);
        const authUrl = buildKickAuthorizeUrl({ clientId: cfg.clientId, redirectUri: cfg.redirectUri, codeChallenge: challenge, state });
        return sendJson(res, 200, { authorizationUrl: authUrl }, { 'Set-Cookie': authCookie(req, 'kb_kick', browser, 600) });
      }

      if (method === 'GET' && pathname === '/api/auth/kick/callback') {
        const clear = authCookie(req, 'kb_kick', '', 0);
        if (!reqUser) return redirect(res, '/login', clear);
        const limited = await accounts.rate(req, 'kick:callback:' + reqUser.id, 20);
        if (limited) return accounts.tooMany(res, limited);
        const cookies = parseCookies(req);
        const entry = await db.auth.takeOAuth('kick', url.searchParams.get('state'), cookies.kb_kick, cookies.kb_user, Date.now());
        const code = url.searchParams.get('code');
        if (!entry || !code || url.searchParams.has('error')) {
          accounts.audit('kick.callback_rejected');
          return redirect(res, '/?status=kick_failed', clear);
        }
        try {
          const cfg = await getKickConfig(req);
          const token = await kickOAuth.exchangeKickCode({
            clientId: cfg.clientId, clientSecret: cfg.clientSecret, redirectUri: cfg.redirectUri,
            code, codeVerifier: entry.verifier,
          });
          if (!token?.access_token) throw new Error('Kick did not return an access token');
          const profile = await kickOAuth.fetchKickUserAndChannel(token.access_token);
          if (entry.target_id && entry.target_id !== String(profile.kickUserId)) {
            return redirect(res, '/?status=kick_wrong_account', clear);
          }
          const current = await getAuthenticatedUser(req);
          if (current?.id !== reqUser.id) return redirect(res, '/login', clear);
          const streamer = await db.upsertKickStreamer({
            ...profile, accessToken: token.access_token, refreshToken: token.refresh_token || '',
            expiresIn: token.expires_in || 3600, scopes: typeof token.scope === 'string' ? token.scope : KICK_DEFAULT_SCOPES.join(' '),
            userId: reqUser.id, sessionId: cookies.kb_user,
          });
          if (!streamer) return redirect(res, '/?status=kick_in_use', clear);
          await db.setUserActiveStreamer(reqUser.id, streamer.id);
          if (cfg.publicBaseUrl.startsWith('https:')) {
            kickOAuth.subscribeKickEvents(token.access_token, profile.kickUserId).catch(() => accounts.audit('kick.subscription_failed'));
          }
          accounts.audit('kick.linked');
          return redirect(res, '/?status=kick_linked', clear);
        } catch {
          accounts.audit('kick.callback_failed');
          return redirect(res, '/?status=kick_failed', clear);
        }
      }

      if (method === 'POST' && pathname === '/api/auth/kick/disconnect') {
        if (!reqUser) return sendError(res, 401, 'Sign in to disconnect a Kick account.');
        const body = await readJsonBody(req);
        if (body?.confirm !== true) return sendError(res, 400, 'Confirm that you want to disconnect your Kick account.');
        const streamer = await db.getStreamerByIdForUser(String(body.streamerId || ''), reqUser.id);
        if (!streamer?.kick_user_id) return sendError(res, 404, 'Kick connection not found.');
        if (hours.locked(streamer)) return sendError(res, 409, 'End Happy Hour and wait for prices to restore first.');
        if (claims.locked(streamer)) return sendError(res,409,'Resume reward claiming before disconnecting Kick.');
        if (!(await db.disconnectKick(streamer, reqUser.id))) return sendError(res, 409, 'The connection changed. Refresh and try again.');
        const results = await Promise.allSettled([
          kickOAuth.revokeKickToken(streamer.access_token, 'access_token'),
          kickOAuth.revokeKickToken(streamer.refresh_token, 'refresh_token'),
        ]);
        const providerRevoked = results.every((result) => result.status === 'fulfilled');
        accounts.audit(providerRevoked ? 'kick.disconnected' : 'kick.disconnected_revocation_unconfirmed');
        return sendJson(res, 200, { ok: true, providerRevoked });
      }

      // Streamer settings & overlay controls
      if (method === 'POST' && pathname === '/api/streamer/bot-test') {
        if (!reqUser) return sendError(res,401,'Sign in first.');
        const s = await getCurrentStreamer(req,reqUser);
        const body = await readJsonBody(req,2048);
        if (body.streamerId !== s.id || body.confirm !== true || s.user_id !== reqUser.id)
          return sendError(res,409,'Check the selected channel.');
        if (!s.access_token || s.kick_reconnect || s.is_demo) return sendError(res,409,'Reconnect Kick first.');
        if (await accounts.rate(req,'bot-test:'+reqUser.id,2)) return accounts.tooMany(res);
        const token = await getValidStreamerToken(db,s,await getKickConfig(req));
        try {
          await testKickBot(token);
          return sendJson(res,200,{sent:true});
        } catch (error) {
          const p = error.payload;
          const detail = [...new Set([p?.message,p?.error?.message,p?.error,p?.data?.message,p?.data?.error,p?.data?.reason,p?.data]
            .filter(x => typeof x === 'string' && x !== 'OK' && !x.includes(token)))]
            .join(' · ').replace(/[A-Za-z0-9_=-]{26,}/g,'[redacted]').slice(0,220);
          return sendJson(res,200,{sent:false,status:error.status || null,
            detail:detail || (error.code === 'CHAT_NOT_SENT' ? 'is_sent=false' : 'No delivery confirmation')});
        }
      }
      if (pathname === '/api/streamer/claim-status' && method === 'GET') {
        if(req.delegateGrant){const limited=await accounts.rate(req,'delegate-claim-status:'+req.delegateStreamer.id,12,60000);if(limited)return accounts.tooMany(res,limited);}
        const s = await getCurrentStreamer(req, reqUser);
        if (!s.access_token || s.kick_reconnect || s.is_demo) return sendError(res,409,'Reconnect Kick to verify rewards.');
        try {
          const token = await getValidStreamerToken(db,s,await getKickConfig(req));
          const [list,chatWrite] = await Promise.all([getKickRewards(token),checkChatPermission(token).catch(()=>null)]);
          return sendJson(res,200,{id:s.id,chatWrite,...inspectClaims(await db.listRewards(s.id),list,s)});
        } catch (error) { return sendError(res,502,kickClaimError(error.status)); }
      }
      if (pathname === '/api/streamer/claim-messages' && method === 'POST') {
        const streamer = await getCurrentStreamer(req, reqUser);
        if (!streamer || (reqUser && String(streamer.user_id)!==String(reqUser.id))) return sendError(res,403,'Select your own channel.');
        const body = await readJsonBody(req,8192);
        if (body?.streamerId !== streamer.id) return sendError(res,409,'Refresh the selected channel.');
        let messages;
        try { messages = validateClaimMessages(body.messages); }
        catch (error) { return sendError(res,400,error.message); }
        await db.saveClaimMessages(streamer.id,messages);
        res.setHeader('Cache-Control','no-store');
        return sendJson(res,200,{id:streamer.id,messages});
      }
      if (pathname === '/api/streamer/claim-pause' && method === 'POST') {
        const streamer = await getCurrentStreamer(req, reqUser);
        const body = await readJsonBody(req);
        if (body.streamerId !== streamer.id || typeof body.paused !== 'boolean')
          return sendError(res,400,'Refresh the selected channel and try again.');
        let outcome;
        try { outcome = await claims.change(streamer.id, body.paused); }
        catch (error) { outcome = {warning:kickClaimError(error.status),announcement:'none'}; }
        const fresh = await db.getStreamerById(streamer.id);
        return sendJson(res,200,{id:fresh.id, status:claimStatus(fresh), legacy_pause:Boolean(fresh.claim_pause && !JSON.parse(fresh.claim_pause).hidden), ...outcome});
      }
      if (pathname === '/api/streamer/happy-hour' && (method === 'POST' || method === 'GET')) {
        const streamer = await getCurrentStreamer(req, reqUser);
        let error;
        if (method === 'POST') {
          const body = await readJsonBody(req);
          if (body.streamerId !== streamer.id) return sendError(res,409,'Refresh the selected channel.');
          if (body.minutes !== 0 && claims.locked(streamer)) return sendError(res,409,'Resume reward claiming before starting Happy Hour.');
          try { error = await hours.change(streamer.id, body.minutes); }
          catch { error = 'Check the Kick connection and refresh to verify prices.'; }
        }
        const fresh = await db.getStreamerById(streamer.id);
        return sendJson(res, 200, { id: fresh.id, hour: hourStatus(fresh), warning: error });
      }

      if (method === 'PATCH' && pathname === '/api/streamer/settings') {
        const streamer = await getCurrentStreamer(req, reqUser);
        const body = await readJsonBody(req);
        if (['sound_overlay_size','gif_overlay_size'].some(k=>body[k]!==undefined)) {
          if (String(body.streamerId)!==String(streamer.id)) return sendError(res,409,'Refresh the selected channel.');
          for (const k of ['sound_overlay_size','gif_overlay_size']) {
            if (body[k]!==undefined&&!validRewardSize(body[k])) return sendError(res,400,'Overlay size must be a whole number from 30 to 100%.');
          }
        }
        if(opacityFields.some(k=>body[k]!==undefined)){
          if(String(body.streamerId)!==String(streamer.id))return sendError(res,409,'Refresh the selected channel.');
          for(const k of opacityFields)if(body[k]!==undefined&&!validOpacity(body[k]))return sendError(res,400,'Background opacity must be a whole number from 0 to 100%.');
        }
        if (body.default_overlay_position !== undefined) {
          body.default_overlay_position = cleanDefaultOverlayPos(body.default_overlay_position);
        }
        if (body.global_cooldown_sec !== undefined && (!Number.isInteger(body.global_cooldown_sec) ||
            body.global_cooldown_sec < 0 || body.global_cooldown_sec > 300)) {
          return sendError(res,400,'Global cooldown must be a whole number from 0 to 300 seconds.');
        }
        for (const [key,max] of [['reward_viewer_cooldown_sec',300],['reward_queue_limit',12]]) {
          if (body[key] !== undefined && (!Number.isInteger(body[key]) || body[key] < 0 || body[key] > max)) return sendError(res,400,'Invalid reward anti-spam setting.');
        }
        const updated = await db.updateStreamerSettings(streamer.id, body);
        if(opacityFields.some(k=>body[k]!==undefined))hub.appearance(streamer.id,overlayAppearance(updated));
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
        const pending=(await db.raw.execute({sql:'SELECT count(*) AS total FROM media_cleanup WHERE streamer_id=?',args:[streamer.id]})).rows[0].total;
        return sendJson(res, 200, { sounds:req.delegateGrant?sounds.map(({owner_user_id,...sound})=>sound):sounds, pendingCleanup:Number(pending) });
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
          rawBuf = await readBodyBuffer(req, req.delegateGrant ? DELEGATE_UPLOAD_BYTES : 50 * 1024 * 1024);
        } catch (err) {
          if (err?.status === 413) {
            return sendJson(res, 413, {
              error: req.delegateGrant ? 'Moderator uploads are limited to 8 MB combined.' : 'The full upload exceeds 50 MB. Trim the audio or choose a smaller image.',
            }, { Connection: 'close' });
          }
          throw err;
        }
        const { fields, files } = parseMultipart(rawBuf, contentType);
        if(req.delegateGrant&&!validDelegateMedia(req,fields.imageUrl))return sendError(res,400,'Use a valid HTTPS or uploaded media URL.');
        const audioFile = files.find((f) => f.fieldName === 'audio') || files[0];
        if (!audioFile || !audioFile.data.length) {
          return sendError(res, 400, 'No audio file provided');
        }
        const ext = path.extname(audioFile.filename).toLowerCase() || '.mp3';
        if (!ALLOWED_AUDIO_EXT.has(ext)) {
          return sendError(res, 400, `Unsupported audio format (${ext}). Supported: MP3, WAV, OGG, OPUS, WebM, M4A, MP4, AAC, FLAC.`);
        }
        const audioMime = (req.delegateGrant ? MIME_TYPES[ext] : audioFile.contentType || MIME_TYPES[ext]) || 'audio/mpeg';
        const audioFilename = `${crypto.randomUUID()}${ext}`;
        let audioUrl = `/media/uploads/${audioFilename}`;
        if (r2.enabled) {
          const r2AudioKey = `uploads/${audioFilename}`;
          const uploaded = await r2.putObject(r2AudioKey, audioFile.data, audioMime);
          audioUrl = uploaded.url;
          if (audioFile.data.length <= MAX_MEDIA_CACHE_ITEM_BYTES) {
            setCachedMedia(r2AudioKey, Buffer.from(audioFile.data), audioMime);
          }
        } else {
          fs.writeFileSync(path.join(uploadsDir, audioFilename), audioFile.data);
        }

        const imageFile = files.find((f) => f.fieldName === 'image');
        const uploadedImgUrl = await persistUploadedImage(imageFile, Boolean(req.delegateGrant));
        const imageUrl = uploadedImgUrl || (fields.imageUrl || '').trim();
        rawBuf = null;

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
          is_public: !req.delegateGrant && (fields.isPublic === 'true' || fields.isPublic === '1'),
        });

        return sendJson(res, 201, { sound });
      }

      if (method === 'POST' && (pathname === '/api/media/upload-image' || pathname === '/api/media/upload-media')) {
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
          rawBuf = await readBodyBuffer(req, req.delegateGrant ? DELEGATE_UPLOAD_BYTES : 25 * 1024 * 1024);
        } catch (err) {
          if (err?.status === 413) {
            return sendJson(res, 413, { error: req.delegateGrant ? 'Moderator uploads are limited to 8 MB.' : 'Media file exceeds 25 MB.' }, { Connection: 'close' });
          }
          throw err;
        }
        const { files } = parseMultipart(rawBuf, contentType);
        const imageFile = files.find((f) => f.fieldName === 'image' || f.fieldName === 'media') || files[0];
        if (!imageFile || !imageFile.data.length) {
          return sendError(res, 400, 'No GIF, image, or MP4 file provided');
        }
        const ext = path.extname(imageFile.filename).toLowerCase();
        if (!ALLOWED_IMAGE_EXT.has(ext) || (req.delegateGrant && ext === '.svg')) {
          return sendError(res, 400, `Unsupported media format (${ext || 'unknown'}). Use GIF, MP4, WebM, PNG, JPG, WebP, or SVG.`);
        }
        const imageUrl = await persistUploadedImage(imageFile, Boolean(req.delegateGrant));
        rawBuf = null;
        return sendJson(res, 201, { imageUrl });
      }

      if (method === 'GET' && pathname === '/api/gifs/search') {
        const limited = await accounts.rate(req, 'gifsearch:' + (reqUser?.id || requestIp(req)), 60);
        if (limited) return accounts.tooMany(res, limited);
        const q = url.searchParams.get('q') || '';
        const limit = Number(url.searchParams.get('limit') || 18);
        try {
          const result = await searchExternalGifs({ query: q, limit, reqUser });
          return sendJson(res, 200, {
            ...result,
            isOwner: await isOwnerUser(req, reqUser),
            canConfigure: !result.envLocked && Boolean(reqUser || isLocalRequest(req)),
          });
        } catch (err) {
          return sendError(res, err?.status || 502, err?.message || 'Unable to search GIFs right now.');
        }
      }

      if (method === 'POST' && pathname === '/api/sounds/from-url') {
        const streamer = await getCurrentStreamer(req, reqUser);
        const body = await readJsonBody(req);
        const audioUrl = String(body.audioUrl || '').trim();
        if(req.delegateGrant&&(!validDelegateMedia(req,audioUrl)||!validDelegateMedia(req,body.imageUrl)))return sendError(res,400,'Use a valid HTTPS or uploaded media URL.');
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
          is_public: !req.delegateGrant && body.isPublic === true,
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
        const deleted = await db.deleteSound(soundId, streamer.id, !reqUser && isLocalRequest(req), reqUser?.id || '', cleanup.prepare);
        if (!deleted) return sendError(res, 404, 'Sound not found or cannot delete built-in sound');
        const outcomes=await Promise.all(deleted.jobs.map(cleanup.processJob));
        for (const url of new Set([deleted.audio_url,deleted.image_url])) {
          if (!url?.startsWith('/media/uploads/') || await cleanup.shared(url)) continue;
          const file=safeResolve(uploadsDir,url.slice('/media/uploads/'.length));
          if(file && fs.existsSync(file)) fs.unlinkSync(file);
        }
        return sendJson(res, 200, {ok:true, cleanup:outcomes.includes('pending')?'pending':
          outcomes.includes('shared')?'shared':outcomes.length?'verified':'none'});
      }

      function validEffects(body) {
        return [['fx_volume',0,3],['bass_db',0,18],['pitch_st',-12,12]].every(([key,min,max]) =>
          !Object.hasOwn(body,key) || (Number.isFinite(body[key]) && body[key]>=min && body[key]<=max));
      }
      // Channel Point Rewards
      if (method === 'GET' && pathname === '/api/rewards') {
        const streamer = await getCurrentStreamer(req, reqUser);
        return sendJson(res, 200, { rewards: await db.listRewards(streamer.id) });
      }

      if (method === 'POST' && pathname === '/api/rewards') {
        const streamer = await getCurrentStreamer(req, reqUser);
        if (claims.locked(streamer)) return sendError(res,409,'Resume reward claiming before changing synced rewards.');
        const body = await readJsonBody(req);
        if (!validEffects(body)) return sendError(res,400,'Invalid sound effect settings');
        if(req.delegateGrant&&!validDelegateMedia(req,body.image_url))return sendError(res,400,'Use a valid HTTPS or uploaded media URL.');
        if (!body.title || !String(body.title).trim()) {
          return sendError(res, 400, 'Reward title is required');
        }
        if (body.sound_id && !(await db.canUseSound(body.sound_id, streamer.id, reqUser?.id))) {
          return sendError(res, 403, 'Sound does not belong to your account.');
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
            kickSyncWarning = 'Kick could not sync the reward. Check the Kick connection and try again.';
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
          fx_volume: body.fx_volume, bass_db: body.bass_db, pitch_st: body.pitch_st,
          chat_command: String(body.chat_command || '').trim(),
          tts_enabled: false,
          is_user_input_required: Boolean(body.is_user_input_required),
          is_enabled: body.is_enabled !== false,
          max_duration_sec: Number(body.max_duration_sec ?? 15),
          alert_style: body.alert_style || 'inherit',
          overlay_position: cleanOverlayPos(body.overlay_position),
          image_url: body.image_url || '',
          is_mystery: Boolean(body.is_mystery),
          mystery_category: String(body.mystery_category || 'All'),
        });
        return sendJson(res, 201, { reward, kickSyncWarning });
      }

      if (method === 'PATCH' && pathname.startsWith('/api/rewards/')) {
        const streamer = await getCurrentStreamer(req, reqUser);
        if (claims.locked(streamer)) return sendError(res,409,'Resume reward claiming before changing synced rewards.');
        if (hours.locked(streamer)) return sendError(res, 409, 'End Happy Hour and wait for prices to restore first.');
        const rewardId = pathname.slice('/api/rewards/'.length);
        const body = await readJsonBody(req);
        if (!validEffects(body)) return sendError(res,400,'Invalid sound effect settings');
        if(req.delegateGrant&&!validDelegateMedia(req,body.image_url))return sendError(res,400,'Use a valid HTTPS or uploaded media URL.');
        if (body.sound_id && !(await db.canUseSound(body.sound_id, streamer.id, reqUser?.id))) {
          return sendError(res, 403, 'Sound does not belong to your account.');
        }
        delete body.kick_reward_id;
        if(req.delegateGrant)for(const key of Object.keys(body))if(!['title','cost','description','background_color','sound_id','chat_command','is_user_input_required','is_enabled','max_duration_sec','fx_volume','bass_db','pitch_st','overlay_position','image_url','is_mystery','mystery_category','syncToKick'].includes(key))delete body[key];
        if (body.overlay_position !== undefined) body.overlay_position = cleanOverlayPos(body.overlay_position);
        const updated = await db.updateReward(rewardId, streamer.id, body);
        if (!updated) return sendError(res, 404, 'Reward not found');

        let kickSyncWarning = '';
        if (updated.kick_reward_id && streamer.access_token && !streamer.is_demo) {
          try {
            const cfg = await getKickConfig(req);
            const token = await getValidStreamerToken(db, streamer, cfg);
            await updateKickReward(token, updated.kick_reward_id, updated);
          } catch (err) {
            kickSyncWarning = 'Kick could not sync the reward. Check the Kick connection and try again.';
          }
        }
        return sendJson(res, 200, { reward: updated, kickSyncWarning });
      }

      if (method === 'DELETE' && pathname.startsWith('/api/rewards/')) {
        const streamer = await getCurrentStreamer(req, reqUser);
        if (claims.locked(streamer)) return sendError(res,409,'Resume reward claiming before changing synced rewards.');
        if (hours.locked(streamer)) return sendError(res, 409, 'End Happy Hour and wait for prices to restore first.');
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
        if (claims.locked(streamer)) return sendError(res,409,'Resume reward claiming before changing synced rewards.');
        if (hours.locked(streamer)) return sendError(res, 409, 'End Happy Hour and wait for prices to restore first.');
        if (!streamer.access_token || streamer.is_demo || streamer.kick_reconnect) {
          return sendError(res, 400, 'Connect your Kick account first to sync live Kick Channel Point rewards.');
        }
        const cfg = await getKickConfig(req);
        let token, remoteRewards;
        try {
          token = await getValidStreamerToken(db, streamer, cfg);
          remoteRewards = await getKickRewards(token);
        } catch (error) {
          if (error.status === 401) await db.flagKickReconnect(streamer);
          if ((await db.getStreamerById(streamer.id))?.kick_reconnect) {
            return sendError(res, 409, 'Reconnect your Kick account before syncing rewards.');
          }
          return sendError(res, 502, 'Kick could not sync rewards. Try again shortly.');
        }
        let imported = 0;
        let pushed = 0;

        for (const rr of remoteRewards) {
          if(isClaimNotice(streamer,rr))continue;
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
        await db.markKickSynced(streamer.id);

        return sendJson(res, 200, {
          ok: true,
          imported,
          pushed,
          rewards: await db.listRewards(streamer.id),
          webhookStatus: webhookStatus.map(({ event, ok }) => ({ event, ok })),
        });
      }

      if(pathname==='/api/stream-fun'&&['GET','POST'].includes(method)){
        if(!reqUser)return sendError(res,401,'Sign in first.');
        const s=await getCurrentStreamer(req,reqUser);
        if(!s||String(s.user_id)!==String(reqUser.id))return sendError(res,403,'Select your own channel.');
        res.setHeader('Cache-Control','no-store');
        if(method==='GET')return sendJson(res,200,{streamerId:s.id,sources:hub.getFunClientCount(s.id)});
        const body=await readJsonBody(req,8000);
        if(String(body?.streamerId)!==String(s.id))return sendError(res,400,'Channel changed. Reload the page.');
        if(body.action==='effect')return sendJson(res,200,{streamerId:s.id,...streamFun.activate(s.id,body.effect)});
        return sendError(res,400,'Choose a valid action.');
      }
      if(pathname==='/api/stream-markers'&&['GET','POST'].includes(method)){
        if(!reqUser&&!req.delegateGrant)return sendError(res,401,'Sign in first.');
        const s=await getCurrentStreamer(req,reqUser);
        if(!s||(!req.delegateGrant&&String(s.user_id)!==String(reqUser.id))||!s.kick_user_id||s.is_demo)return sendError(res,403,'Select your own connected Kick channel.');
        res.setHeader('Cache-Control','no-store');
        const limited=await accounts.rate(req,'stream-markers:'+s.id,30,60000);
        if(limited)return accounts.tooMany(res,limited);
        if(method==='GET')return sendJson(res,200,{streamerId:s.id,...await streamMarkers.get(s)});
        const body=await readJsonBody(req,4096);
        if(String(body?.streamerId)!==String(s.id))return sendError(res,400,'Channel changed. Reload the dashboard.');
        try{return sendJson(res,200,{streamerId:s.id,...(body.action==='activity'?await streamMarkers.activity(s,String(body.streamId||'')):await streamMarkers.change(s,body,markerReceipt))})}
        catch(e){if([400,404,409,502].includes(e.status))return sendError(res,e.status,e.message);throw e}
      }
      if(pathname==='/api/stream-context'&&['GET','POST'].includes(method)){
        if(!req.delegateGrant&&(!reqUser||!['01','02'].includes(await db.clipSlot(reqUser.id))))return sendError(res,403,'An assigned PC is required.');
        const s=await getCurrentStreamer(req,reqUser);
        if(!s||(!req.delegateGrant&&String(s.user_id)!==String(reqUser.id)))return sendError(res,403,'Select your own channel.');
        res.setHeader('Cache-Control','no-store');
        if(method==='GET')return sendJson(res,200,{streamerId:s.id,...await streamContext.get(s.id)});
        const body=await readJsonBody(req,410000);
        if(String(body?.streamerId)!==String(s.id))return sendError(res,400,'Channel changed. Reload the dashboard.');
        if(!['save','on','off','test'].includes(body.action))return sendError(res,409,'Refresh the dashboard and choose an explicit action.');
        const publishedAt=Date.now(),result=await streamContext.set(s.id,body.action,body.config);
        // Apply live context first; timeline recording is bounded best-effort and never delays OBS.
        if(body.action==='on'||body.action==='off'){
          const profile=result.config.profiles[result.config.preset];
          void streamMarkers.recordContext(s,body.action==='off'?'Stream context hidden':'Context: '+profile.title+(profile.sub?' · '+profile.sub:''),publishedAt);
        }
        return sendJson(res,200,{streamerId:s.id,...result});
      }
      if(['/api/stream-hijack','/api/stream-cinematic'].includes(pathname)&&['GET','POST'].includes(method)){
        if(!reqUser||!['01','02'].includes(await db.clipSlot(reqUser.id)))return sendError(res,403,'An assigned PC is required.');
        const s=await getCurrentStreamer(req,reqUser);
        if(!s||String(s.user_id)!==String(reqUser.id))return sendError(res,403,'Select your own channel.');
        res.setHeader('Cache-Control','no-store');
        const effect=pathname==='/api/stream-cinematic'?cinematic:hijack;
        if(method==='GET')return sendJson(res,200,{streamerId:s.id,...await effect.get(s.id)});
        const body=await readJsonBody(req,2048);
        if(String(body?.streamerId)!==String(s.id)||typeof body.active!=='boolean')return sendError(res,400,'Choose a valid mode for your channel.');
        return sendJson(res,200,{streamerId:s.id,...await effect.set(s.id,body.active)});
      }

      if(pathname==='/api/engagement-alerts'&&['GET','POST'].includes(method)){
        if(!reqUser||!['01','02'].includes(await db.clipSlot(reqUser.id)))return sendError(res,403,'An assigned PC is required.');
        const s=await getCurrentStreamer(req,reqUser);
        if(!s||String(s.user_id)!==String(reqUser.id))return sendError(res,403,'Select your own channel.');
        res.setHeader('Cache-Control','no-store');
        if(method==='GET'){
          const sounds=await db.listSoundsForStreamer(s.id,{userId:reqUser.id});
          return sendJson(res,200,{streamerId:s.id,config:await engagement.get(s.id),sources:hub.getEngagementClientCount(s.id),connected:!!(s.access_token&&!s.kick_reconnect&&!s.is_demo),sounds:sounds.map(({id,title})=>({id,title}))});
        }
        const body=await readJsonBody(req,16000);
        if(String(body.streamerId)!==String(s.id))return sendError(res,400,'Channel changed. Reload the page.');
        if(body.action==='save')return sendJson(res,200,{config:await engagement.save(s,body.config)});
        if(body.action==='test')return sendJson(res,200,{sent:await engagement.test(s,body.type)});
        if(body.action==='connect'){
          if(!s.access_token||s.kick_reconnect||s.is_demo)return sendError(res,400,'Connect your Kick account first.');
          if(await accounts.rate(req,'engagement-connect:'+reqUser.id,3))return accounts.tooMany(res);
          try{
            const token=await getValidStreamerToken(db,s,await getKickConfig(req));
            const events=await ensureEngagementEvents(token,s.kick_user_id);
            return sendJson(res,200,{events});
          }catch{return sendError(res,400,'Kick could not verify event subscriptions. Reconnect Kick and try again.');}
        }
        return sendError(res,400,'Choose a valid action.');
      }
      if ((pathname === '/api/bot-timers' && ['GET','POST'].includes(method)) || (pathname==='/api/bot-send' && method==='POST')) {
        if(!reqUser)return sendError(res,401,'Sign in first.');
        const streamer=await getCurrentStreamer(req,reqUser);
        if(!streamer||String(streamer.user_id)!==String(reqUser.id))return sendError(res,403,'Select your own channel.');
        res.setHeader('Cache-Control','no-store');
        const canSend=Boolean(streamer.access_token&&!streamer.is_demo&&!streamer.kick_reconnect&&hasChatWrite(streamer));
        if(method==='GET')return sendJson(res,200,{streamerId:streamer.id,canSend,...await botTimers.get(streamer.id)});
        const body=await readJsonBody(req,20000);
        if(pathname==='/api/bot-send'){
          if(String(body?.streamerId)!==String(streamer.id)||body.confirm!==true)return sendError(res,400,'Check the selected channel and confirm sending.');
          if(!canSend)return sendError(res,400,'Connect Kick with chat permission first.');
          let manual;
          try{manual=prepareManualChat(body)}catch(error){return sendError(res,400,error.message)}
          let limited=await accounts.rate(req,'bot-manual:'+streamer.id,1,10_000);
          if(limited)return accounts.tooMany(res,limited);
          if(manual.target){
            if(await db.isBotChatOptedOut(null,manual.target))return sendError(res,403,'This viewer has opted out of bot messages.');
            limited=await accounts.rate(req,'bot-manual-viewer:'+streamer.id+':'+manual.target.toLowerCase(),1,90_000);
            if(limited)return accounts.tooMany(res,limited);
          }
          try{await sendTrackedBot(streamer,manual.content);return sendJson(res,200,{streamerId:streamer.id,sent:true})}
          catch{return sendError(res,502,'Kick did not confirm delivery. Check chat before retrying.')}
        }
        return sendJson(res,200,{streamerId:streamer.id,canSend,...await botTimers.save(streamer.id,body,canSend)});
      }
      if (['/api/social-cards','/api/social-timer'].includes(pathname) && (method==='GET'||(method==='POST'&&pathname==='/api/social-cards'))) {
        if (!reqUser || !['01','02'].includes(await db.clipSlot(reqUser.id))) return sendError(res,403,'An assigned PC is required.');
        const streamer=await getCurrentStreamer(req,reqUser);
        if (!streamer || String(streamer.user_id)!==String(reqUser.id)) return sendError(res,403,'Select your own channel.');
        res.setHeader('Cache-Control','no-store');
        if(method==='GET'){
          const config=await social.get(streamer.id);
          return sendJson(res,200,{streamerId:streamer.id,...(pathname==='/api/social-cards'?{config}:{}),timer:social.timer(streamer.id,config)});
        }
        const body=await readJsonBody(req,375000);
        const result=await social.manage(streamer.id,body);
        return sendJson(res,200,{...result,timer:social.timer(streamer.id,await social.get(streamer.id))});
      }

      // Test / Simulate Trigger in OBS Overlay
      if (method === 'POST' && pathname === '/api/alerts/test') {
        const streamer = await getCurrentStreamer(req, reqUser);
        const body = await readJsonBody(req);
        if(req.delegateGrant&&(typeof body.rewardId!=='string'||Object.keys(body).some(k=>k!=='rewardId')))
          return sendError(res,400,'Select an existing reward to test.');
        const reward = body.rewardId ? await db.getRewardById(body.rewardId) : null;
        if(req.delegateGrant&&!reward)return sendError(res,404,'Reward not found');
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
          redeemerId: body.userId ? String(body.userId) : '',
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

      // Public Viewer Soundboard API
      if (method === 'GET' && pathname.startsWith('/api/public/board/')) {
        const slug = decodeURIComponent(pathname.slice('/api/public/board/'.length));
        const streamer = await db.getStreamerBySlug(slug);
        if (!streamer) return sendError(res, 404, 'Channel soundboard not found');
        const rewards = (await db.listRewards(streamer.id)).filter((r) => r.is_enabled);
        if (url.searchParams.get('status') === 'claims') {
          return sendJson(res,200,{claim_status:claimStatus(streamer)});
        }
        const promotion = hourStatus(streamer);
        const allowed = await db.listPublicBoardSounds(streamer.id);
        const audioById = new Map(allowed.map((sound) => [sound.id, sound]));
        return sendJson(res, 200, {
          claim_status: claimStatus(streamer),
          channel: {
            username: streamer.username,
            slug: streamer.slug,
            avatar_url: streamer.avatar_url,
          },
          rewards: rewards.map((r) => ({
            id: r.id, title: r.title, description: r.description,
            cost: promotion?.phase === 'active' && promotion.ids.includes(String(r.kick_reward_id)) ? 1 : r.cost,
            background_color: r.background_color, image_url: r.image_url,
            sound_title: audioById.get(r.sound_id)?.title || '',
            sound_audio_url: audioById.get(r.sound_id)?.audio_url || '',
          })),
          sounds: allowed.filter((s) => s.streamer_id === streamer.id).map(({ id, title, audio_url, image_url }) => ({ id, title, audio_url, image_url })),
        });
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
        const supportsCards=!isPreviewClient && url.searchParams.get('social')==='1';
        const supportsHijack=!isPreviewClient && url.searchParams.get('hijack')==='1';
        const supportsCinematic=!isPreviewClient && url.searchParams.get('cinematic')==='1';
        const supportsContext=!isPreviewClient && url.searchParams.get('context')==='1';
        hub.addOverlayClient(streamer.id, res, isPreviewClient, false, url.searchParams.get('queueack')==='1', url.searchParams.get('build') || '');
        res._kbMeta.fun=!isPreviewClient&&url.searchParams.get('fun')==='1';
        res._kbMeta.appearance=url.searchParams.get('appearance')==='1';
        if(res._kbMeta.appearance)res.write('event: appearance\ndata: '+JSON.stringify(overlayAppearance(streamer))+'\n\n');
        if(!isPreviewClient){
          // Log only connection changes; never log the secret overlay key or tokens.
          const logVersion = () => {
            const {status,connected,current,outdated,unknown}=hub.getOverlayVersionStatus(streamer.id);
            console.info('[obs] version '+JSON.stringify({channel:streamer.username,status,connected,current,outdated,unknown}));
          };
          logVersion();
          res.on('close',logVersion);
        }
        res.on('close',()=>social.disconnect(streamer.id));
        if((supportsCards||supportsHijack||supportsCinematic||supportsContext) && streamer.user_id){
          try {
            if((await Promise.all(['clipPC01','clipPC02'].map(k=>db.getSetting(k)))).includes(String(streamer.user_id))){
              if(supportsHijack)try{await hijack.connect(streamer.id,res)}catch{console.warn('Stream hijack state unavailable');}
              if(supportsCinematic)try{await cinematic.connect(streamer.id,res)}catch{console.warn('Cinematic state unavailable');}
              if(supportsContext)try{await streamContext.connect(streamer.id,res,url.searchParams.get('contextTest')==='1')}catch{console.warn('Context state unavailable');}
              const config=supportsCards?await social.overlay(streamer.id):null;
              if(config&&!res.destroyed){
                res._kbMeta.social=true;
                res._kbMeta.engagement=url.searchParams.get('engagement')==='1';
                res.write('event: social\ndata: '+JSON.stringify({config:social.connect(streamer.id,config)})+'\n\n');
              }
            }else res._kbMeta.social=false;
          } catch {console.warn('Social overlay settings unavailable');}
        }
        return;
      }

      // Official Kick Webhook Receiver
      if (method === 'POST' && pathname === '/api/webhooks/kick') {
        const rawBody = await readBodyBuffer(req, 2 * 1024 * 1024);
        const skipVerify = !production && process.env.KICK_SKIP_WEBHOOK_VERIFY === '1';
        if (!skipVerify) {
          const check = await verifyKickWebhookSignature(req.headers, rawBody);
          if (!check.valid) {
            return sendError(res, 401, 'Invalid Kick webhook signature.');
          }
        }

        const eventType = String(req.headers['kick-event-type'] || '');
        const payload = JSON.parse(rawBody.toString('utf8') || '{}');

        if(Object.values(engagementTypes).includes(eventType)){
          const id=payload?.broadcaster?.user_id;
          const s=id?await db.getStreamerByKickId(id):null;
          if(s?.user_id&&s.access_token&&!s.kick_reconnect)
            await engagement.handle(s,eventType,payload,String(req.headers['kick-event-message-id']||''));
          return sendJson(res,200,{ok:true});
        }
        if (eventType === 'channel.reward.redemption.updated') {
          const broadcasterId = payload?.broadcaster?.user_id || payload?.broadcaster_user_id;
          const streamer = broadcasterId ? await db.getStreamerByKickId(broadcasterId) : null;
          if (!streamer?.access_token || streamer.kick_reconnect) {
            return sendJson(res, 200, { ok: true, ignored: 'Unknown broadcaster' });
          }
          const result = await hub.processKickRedemptionEvent(streamer, payload, 'kick_webhook');
          return sendJson(res, 200, { ok: true, result });
        }

        if (eventType === 'chat.message.sent') {
          const broadcasterId = payload?.broadcaster?.user_id || payload?.broadcaster_user_id;
          const streamer = broadcasterId ? await db.getStreamerByKickId(broadcasterId) : null;
          if (!streamer?.access_token || streamer.kick_reconnect) {
            return sendJson(res, 200, { ok: true, ignored: true });
          }
          const content = String(payload?.content || '').trim();
          if(botChatGuard.isOwn(streamer,payload))return sendJson(res,200,{ok:true,ignored:'Bot message'});
          const preference=chatPreference(content);
          if(preference){
            const viewer=payload.sender?.user_id, username=viewerName(payload.sender?.username);
            if(viewer&&username)await db.setBotChatPreference(viewer,username,preference==='out');
            return sendJson(res,200,{ok:true});
          }
          if(!content.startsWith('!'))return sendJson(res,200,{ok:true});
          if(!streamer.chat_commands_enabled)return sendJson(res,200,{ok:true,ignored:true});
          if (/^!clip(?:\s|$)/i.test(content) && clips.trigger(streamer,
            req.headers['kick-event-message-id'], req.headers['kick-event-message-timestamp'],
            content.slice(5), payload.sender?.username, payload.message_id)) {
            return sendJson(res,200,{ok:true});
          }
          if (streamer.claim_pause) return sendJson(res,200,{ok:true, ignored:'Reward claiming is paused.'});
          const firstWord = content.split(/\s+/)[0];
          const rest = content.slice(firstWord.length).trim();
          if (firstWord.startsWith('!')) {
            const reward = await db.findRewardByChatCommand(streamer.id, firstWord);
            if (reward) {
              const sender = payload?.sender?.username || 'KickChatter';
              const senderId = payload?.sender?.user_id ? String(payload.sender.user_id) : '';
              const result = await hub.dispatchSoundAlert({
                streamer,
                reward,
                redeemerId: senderId,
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

      if(req.delegateGrant)return sendError(res,403,'Moderator action is not permitted.');
      // Static files in /public
      let staticRel = pathname === '/' ? 'index.html' : pathname.slice(1);
      const staticPath = safeResolve(publicDir, staticRel);
      if (staticPath && fs.existsSync(staticPath) && fs.statSync(staticPath).isFile()) {
        if (staticRel === 'index.html') {
          res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' https: data: blob:; media-src 'self' https: http: blob:; frame-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'");
        }
        return serveFile(req, res, staticPath, 'no-cache');
      }

      return sendError(res, 404, 'Not found');
    } catch (err) {
      if (res.destroyed) return;
      if (err?.status === 413) {
        return sendJson(res, 413, { error: err.message }, { Connection: 'close' });
      }
      if ([400, 415].includes(err?.status)) return sendError(res, err.status, err.message);
      console.error('[server] request failed');
      return sendError(res, 500, 'The request could not be completed.');
    } finally { req.releaseDelegate?.(); }
  });

  server.requestTimeout = 0;

  return {
    server,
    db,
    r2,
    hub,
    close: async () => {
      clearInterval(hourTimer);
      clearInterval(socialTimer);
      clearInterval(botTimer);
      hub.stopBackgroundPoller();
      await cleanup.stop();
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
  const migrateOnly = process.argv.includes('--migrate');
  const app = await createApp({ port, enablePoller: !migrateOnly });
  if (migrateOnly) {
    await app.close();
    console.log('KickBlerp database migrations applied.');
  } else {
    app.server.listen(port, () => {
      console.log(`\n  KickBlerp Studio is running!`);
      console.log(`  Dashboard:       http://localhost:${port}`);
      console.log(`  Kick Webhook:    http://localhost:${port}/api/webhooks/kick\n`);
    });
  }
}
