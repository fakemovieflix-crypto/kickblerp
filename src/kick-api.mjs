import {engagementTypes} from './engagement.mjs';
import crypto from 'node:crypto';

const KICK_AUTH_URL = 'https://id.kick.com/oauth/authorize';
const KICK_TOKEN_URL = 'https://id.kick.com/oauth/token';
const KICK_API_BASE = 'https://api.kick.com/public/v1';

export const KICK_DEFAULT_SCOPES = [
  'user:read',
  'channel:read',
  'channel:rewards:read',
  'channel:rewards:write',
  'events:subscribe',
  'chat:write',
];

function base64Url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function createPkcePair() {
  const verifier = base64Url(crypto.randomBytes(32));
  const challenge = base64Url(crypto.createHash('sha256').update(verifier).digest());
  const state = base64Url(crypto.randomBytes(16));
  return { verifier, challenge, state };
}

export function buildKickAuthorizeUrl({ clientId, redirectUri, codeChallenge, state, scopes = KICK_DEFAULT_SCOPES }) {
  const url = new URL(KICK_AUTH_URL);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', scopes.join(' '));
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  return url.toString();
}

async function postTokenForm(params, errorLabel) {
  const body = new URLSearchParams(params).toString();
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(KICK_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
        'User-Agent': 'KickBlerp/1.0',
      },
      body,
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (res.ok) return data;
    lastErr = Object.assign(new Error(errorLabel), { status: res.status });
    if (res.status >= 500 && attempt < 3) {
      await new Promise((r) => setTimeout(r, 600 * attempt));
      continue;
    }
    throw lastErr;
  }
  throw lastErr;
}

export async function exchangeKickCode({ clientId, clientSecret, redirectUri, code, codeVerifier }) {
  return postTokenForm(
    {
      grant_type: 'authorization_code',
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
      code_verifier: codeVerifier,
    },
    'Kick token exchange failed'
  );
}

export async function refreshKickToken({ clientId, clientSecret, refreshToken }) {
  return postTokenForm(
    {
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    },
    'Kick token refresh failed'
  );
}

// Respect Kick throttling for redemption polling and accept/reject calls.
let redemptionBackoffUntil = 0;
async function kickFetch(endpoint, accessToken, options = {}) {
  const redemptionEndpoint = endpoint.startsWith('/channels/rewards/redemptions');
  if (redemptionEndpoint && Date.now() < redemptionBackoffUntil) {
    throw Object.assign(new Error('Kick redemption API is rate limited'), {status:429});
  }
  const res = await fetch(`${KICK_API_BASE}${endpoint}`, {
    ...options,
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  if (redemptionEndpoint && res.status === 429) {
    const retry = res.headers.get('retry-after');
    const seconds = retry !== null && /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry || '') - Date.now();
    redemptionBackoffUntil = Math.max(redemptionBackoffUntil, Date.now() + Math.max(1000, Number.isFinite(seconds) ? seconds : 30000));
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const msg = json?.message || json?.error || `Kick API ${endpoint} failed (${res.status})`;
    const err = new Error(msg);
    err.status = res.status;
    err.payload = json;
    throw err;
  }
  return json;
}

const tokenRefreshes = new WeakMap();

export async function revokeKickToken(token, type) {
  if (!token) return;
  const url = new URL('https://id.kick.com/oauth/revoke');
  url.searchParams.set('token', token);
  url.searchParams.set('token_hint_type', type);
  const result = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  if (!result.ok) throw new Error('Kick did not confirm token revocation');
}

export async function getValidStreamerToken(db, streamer, { clientId, clientSecret }) {
  if (!streamer?.access_token || streamer.kick_reconnect) {
    throw new Error('Streamer has no Kick access token');
  }
  const marginMs = 60 * 1000;
  if (streamer.token_expires_at && Date.now() + marginMs < streamer.token_expires_at) {
    return streamer.access_token;
  }
  if (!streamer.refresh_token || !clientId || !clientSecret) {
    if (Date.now() < streamer.token_expires_at) return streamer.access_token;
    await db.flagKickReconnect(streamer);
    throw new Error('Reconnect your Kick account to continue.');
  }
  if (!tokenRefreshes.has(db)) tokenRefreshes.set(db, new Map());
  const pending = tokenRefreshes.get(db);
  if (pending.has(streamer.id)) return pending.get(streamer.id);
  const refresh = (async () => {
    try {
      const current = await db.getStreamerById(streamer.id);
      if (!current?.access_token || current.kick_reconnect) throw new Error('Reconnect your Kick account to continue.');
      if (Date.now() + marginMs < current.token_expires_at) return current.access_token;
      try {
        const refreshed = await refreshKickToken({ clientId, clientSecret, refreshToken: current.refresh_token });
        if (!refreshed.access_token) throw new Error('Kick did not return an access token');
        const saved = await db.updateStreamerTokens(current, {
          accessToken: refreshed.access_token,
          refreshToken: refreshed.refresh_token || '',
          expiresIn: refreshed.expires_in || 3600,
          scopes: typeof refreshed.scope === 'string' ? refreshed.scope : null,
        });
        if (!saved) {
          await revokeKickToken(refreshed.access_token, 'access_token').catch(() => {});
          if (refreshed.refresh_token) await revokeKickToken(refreshed.refresh_token, 'refresh_token').catch(() => {});
          throw new Error('Kick connection changed while refreshing.');
        }
        return saved;
      } catch (error) {
        if ([400, 401, 403].includes(error.status)) await db.flagKickReconnect(current);
        throw error;
      }
    } finally {
      pending.delete(streamer.id);
    }
  })();
  pending.set(streamer.id, refresh);
  return refresh;
}

export async function fetchKickUserAndChannel(accessToken) {
  const userResp = await kickFetch('/users', accessToken);
  const userObj = Array.isArray(userResp?.data) ? userResp.data[0] : (userResp?.data || userResp);
  const userId = userObj?.user_id ?? userObj?.id;
  if (!/^\d+$/.test(String(userId))) throw new Error('Kick did not return the authorized user identity.');
  const username = userObj?.name || userObj?.username || `kickuser_${userId}`;
  let slug = userObj?.slug || username.toLowerCase();
  const avatarUrl = /^https:\/\//i.test(userObj?.profile_picture || '') ? userObj.profile_picture : '';

  try {
    const chResp = await kickFetch('/channels', accessToken);
    const chObj = Array.isArray(chResp?.data) ? chResp.data[0] : (chResp?.data || chResp);
    if (String(chObj?.broadcaster_user_id) === String(userId) && chObj.slug) slug = chObj.slug;
  } catch {
    // Channel lookup is supplemental; user object already gives identity
  }

  return {
    kickUserId: String(userId),
    username,
    slug,
    avatarUrl,
  };
}

export function hasChatWrite(s) {
  return String(s.kick_scopes || '').split(/[\s,]+/).includes('chat:write');
}

// Inspect the current token without sending a message or relying on cached OAuth scopes.
export async function checkChatPermission(token) {
  const result = await kickFetch('/token/introspect', token, {method:'POST'});
  const data = result?.data;
  if (data?.active === false) return false;
  if (data?.active !== true || !(typeof data.scope === 'string' || Array.isArray(data.scope))) return null;
  return hasChatWrite({kick_scopes:data.scope});
}

export async function announceClaims(token, content) {
  // Kick routes bot messages to the token's channel. Never retry as the streamer.
  if (typeof content !== 'string' || !content.trim()) throw Error('A custom announcement is required');
  return sendBotMessage(token,content);
}

export function testKickBot(token) {
  return sendBotMessage(token,'KickBlerp bot test');
}

export function confirmKickClip(token,viewer,reply) {
  const who = typeof viewer==='string' && /^[a-z0-9_-]{1,40}$/i.test(viewer) ? '@'+viewer+' ' : '';
  const id = typeof reply==='string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(reply) ? reply : undefined;
  return sendBotMessage(token,who+'🎬 Clip saved!',id);
}

export async function sendBotMessage(token,content,reply) {
  const result = await kickFetch('/chat', token, {
    method: 'POST',
    body: JSON.stringify({ type: 'bot', content, reply_to_message_id:reply }),
  });
  if (result?.data?.is_sent !== true) {
    const error = Error('Chat delivery not confirmed');
    error.payload = result;
    if (result?.data?.is_sent === false) error.code = 'CHAT_NOT_SENT';
    throw error;
  }
  return result.data.message_id;
}

export async function getKickRewards(accessToken) {
  const resp = await kickFetch('/channels/rewards', accessToken);
  return Array.isArray(resp?.data) ? resp.data : [];
}

export async function createKickReward(accessToken, reward) {
  const payload = {
    title: String(reward.title).slice(0, 45),
    cost: Math.max(1, Number(reward.cost || 100)),
    description: reward.description ? String(reward.description).slice(0, 200) : undefined,
    background_color: reward.background_color || '#53FC18',
    is_enabled: reward.is_enabled !== undefined ? Boolean(reward.is_enabled) : true,
    is_user_input_required: Boolean(reward.is_user_input_required),
    ...(reward.should_redemptions_skip_request_queue===false ? {should_redemptions_skip_request_queue:false} : {}),
  };
  const resp = await kickFetch('/channels/rewards', accessToken, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return resp?.data || resp;
}

export async function updateKickReward(accessToken, kickRewardId, reward) {
  const payload = {};
  if (reward.title !== undefined) payload.title = String(reward.title).slice(0, 45);
  if (reward.cost !== undefined) payload.cost = Math.max(1, Number(reward.cost));
  if (reward.description !== undefined) payload.description = String(reward.description).slice(0, 200);
  if (reward.background_color !== undefined) payload.background_color = reward.background_color;
  if (reward.is_paused !== undefined) payload.is_paused = Boolean(reward.is_paused);
  if (reward.is_enabled !== undefined) payload.is_enabled = Boolean(reward.is_enabled);
  if (reward.is_user_input_required !== undefined) payload.is_user_input_required = Boolean(reward.is_user_input_required);

  const resp = await kickFetch(`/channels/rewards/${encodeURIComponent(kickRewardId)}`, accessToken, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return resp?.data || resp;
}

export async function deleteKickReward(accessToken, kickRewardId) {
  return kickFetch(`/channels/rewards/${encodeURIComponent(kickRewardId)}`, accessToken, {
    method: 'DELETE',
  });
}

const userNameCache = new Map();

export async function getKickUsernameById(accessToken, userId) {
  if (!userId) return '';
  const key = String(userId);
  if (userNameCache.has(key)) return userNameCache.get(key);
  try {
    const resp = await kickFetch(`/users?id=${encodeURIComponent(key)}`, accessToken);
    const u = Array.isArray(resp?.data) ? resp.data[0] : resp?.data;
    const name = u?.name || u?.username || '';
    if (name) {
      if(userNameCache.size >= 512) userNameCache.delete(userNameCache.keys().next().value);
      userNameCache.set(key, name);
    }
    return name;
  } catch {
    return '';
  }
}

export async function getKickRedemptions(accessToken, status = 'pending') {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  const resp = await kickFetch(`/channels/rewards/redemptions${query}`, accessToken);
  const rawList = Array.isArray(resp?.data) ? resp.data : [];
  const flattened = [];
  for (const entry of rawList) {
    if (Array.isArray(entry?.redemptions)) {
      for (const red of entry.redemptions) {
        flattened.push({
          ...red,
          reward: red.reward || entry.reward || {},
        });
      }
    } else if (entry?.id) {
      flattened.push(entry);
    }
  }
  return flattened;
}

export async function acceptKickRedemption(accessToken, redemptionId) {
  try {
    return await kickFetch('/channels/rewards/redemptions/accept', accessToken, {
      method: 'POST',
      body: JSON.stringify({ ids: [redemptionId] }),
    });
  } catch (err) {
    if (err.status === 400 || err.status === 422) {
      return kickFetch('/channels/rewards/redemptions/accept', accessToken, {
        method: 'POST',
        body: JSON.stringify({ redemption_id: redemptionId }),
      });
    }
    throw err;
  }
}

export async function rejectKickRedemption(accessToken, redemptionId) {
  try {
    return await kickFetch('/channels/rewards/redemptions/reject', accessToken, {
      method: 'POST',
      body: JSON.stringify({ ids: [redemptionId] }),
    });
  } catch (err) {
    if (err.status === 400 || err.status === 422) {
      return kickFetch('/channels/rewards/redemptions/reject', accessToken, {
        method: 'POST',
        body: JSON.stringify({ redemption_id: redemptionId }),
      });
    }
    throw err;
  }
}

// Verify the actual subscriptions, not merely the POST response.
// Run only on explicit sync, account link or process startup, never per redemption.
async function reconcileKickEvents(accessToken, broadcasterUserId, wanted) {
  const query='/events/subscriptions?broadcaster_user_id='+encodeURIComponent(broadcasterUserId);
  async function existing(){
    const r=await kickFetch(query,accessToken);
    if(!Array.isArray(r?.data))throw Error('Kick did not confirm event subscriptions.');
    return new Set(r.data.filter(x=>(x.broadcaster_user_id==null||String(x.broadcaster_user_id)===String(broadcasterUserId)) &&
      (x.version==null||Number(x.version)===1) && (!x.method||x.method==='webhook')).map(x=>x.event||x.name));
  }
  const before=await existing();
  const missing=wanted.filter(event=>!before.has(event));
  for(const name of missing){
    try{await kickFetch('/events/subscriptions',accessToken,{method:'POST',body:JSON.stringify({broadcaster_user_id:Number(broadcasterUserId),events:[{name,version:1}],method:'webhook'})});}
    catch(err){ if(err.status===429) throw err; }
  }
  const after=missing.length?await existing():before;
  return wanted.map(event=>({event,ok:after.has(event)}));
}

export async function subscribeKickEvents(accessToken, broadcasterUserId) {
  const wanted=['channel.reward.redemption.updated','chat.message.sent'];
  try{return await reconcileKickEvents(accessToken,broadcasterUserId,wanted);}catch{return wanted.map(event=>({event,ok:false}));}
}

export async function ensureRewardEvent(accessToken,broadcasterUserId){
  const [result]=await reconcileKickEvents(accessToken,broadcasterUserId,['channel.reward.redemption.updated']);
  return result.ok;
}

export async function ensureEngagementEvents(accessToken,broadcasterUserId){
  return reconcileKickEvents(accessToken,broadcasterUserId,Object.values(engagementTypes));
}

let cachedPublicKey = null;
let cachedPublicKeyAt = 0;

export async function getKickPublicKeyPem(forceRefresh = false) {
  if (!forceRefresh && cachedPublicKey && Date.now() - cachedPublicKeyAt < 30 * 60 * 1000) {
    return cachedPublicKey;
  }
  const res = await fetch(`${KICK_API_BASE}/public-key`, {
    headers: { Accept: 'application/json' },
  });
  const text = await res.text();
  let pem = text;
  try {
    const json = JSON.parse(text);
    pem = json?.data?.public_key || json?.public_key || text;
  } catch {
    // Raw PEM
  }
  if (!pem.includes('BEGIN PUBLIC KEY')) {
    throw new Error('Invalid Kick public key response');
  }
  cachedPublicKey = pem;
  cachedPublicKeyAt = Date.now();
  return pem;
}

export async function verifyKickWebhookSignature(headers, rawBody) {
  const messageId = headers['kick-event-message-id'];
  const timestamp = headers['kick-event-message-timestamp'];
  const signature = headers['kick-event-signature'];
  if (!messageId || !timestamp || !signature) {
    return { valid: false, reason: 'Missing Kick signature headers' };
  }

  // Handle either ISO8601 string or epoch seconds/ms
  let eventMs = Number(timestamp);
  if (Number.isNaN(eventMs)) {
    eventMs = Date.parse(timestamp);
  } else if (eventMs < 1e12) {
    eventMs *= 1000;
  }
  if (Number.isNaN(eventMs) || Math.abs(Date.now() - eventMs) > 5 * 60 * 1000) {
    return { valid: false, reason: 'Timestamp outside 5-minute tolerance window' };
  }

  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const signedMessage = `${messageId}.${timestamp}.${bodyStr}`;

  const verifyWithPem = (pem) => {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(signedMessage);
    verifier.end();
    return verifier.verify(pem, Buffer.from(signature, 'base64'));
  };

  let pem = await getKickPublicKeyPem(false);
  let ok = verifyWithPem(pem);
  if (!ok) {
    // Retry once in case Kick rotated keys
    pem = await getKickPublicKeyPem(true);
    ok = verifyWithPem(pem);
  }
  return { valid: ok, reason: ok ? '' : 'Signature mismatch' };
}
