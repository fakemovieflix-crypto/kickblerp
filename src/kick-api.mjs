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
    });
    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (res.ok) return data;
    lastErr = new Error(data.error_description || data.message || `${errorLabel} (${res.status})`);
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

async function kickFetch(endpoint, accessToken, options = {}) {
  const res = await fetch(`${KICK_API_BASE}${endpoint}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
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

export async function getValidStreamerToken(db, streamer, { clientId, clientSecret }) {
  if (!streamer || !streamer.access_token) {
    throw new Error('Streamer has no Kick access token');
  }
  const marginMs = 60 * 1000;
  if (streamer.token_expires_at && Date.now() + marginMs < streamer.token_expires_at) {
    return streamer.access_token;
  }
  if (!streamer.refresh_token || !clientId || !clientSecret) {
    return streamer.access_token;
  }
  const refreshed = await refreshKickToken({
    clientId,
    clientSecret,
    refreshToken: streamer.refresh_token,
  });
  await db.updateStreamerTokens(streamer.id, {
    accessToken: refreshed.access_token,
    refreshToken: refreshed.refresh_token || '',
    expiresIn: refreshed.expires_in || 3600,
  });
  return refreshed.access_token;
}

export async function fetchKickUserAndChannel(accessToken) {
  const userResp = await kickFetch('/users', accessToken);
  const userObj = Array.isArray(userResp?.data) ? userResp.data[0] : (userResp?.data || userResp);
  const userId = userObj?.user_id ?? userObj?.id;
  const username = userObj?.name || userObj?.username || `kickuser_${userId}`;
  let slug = userObj?.slug || username.toLowerCase();
  let avatarUrl = userObj?.profile_picture || '';

  try {
    const chResp = await kickFetch('/channels', accessToken);
    const chObj = Array.isArray(chResp?.data) ? chResp.data[0] : (chResp?.data || chResp);
    if (chObj?.slug) slug = chObj.slug;
    if (chObj?.broadcaster_user_id && !userId) {
      return {
        kickUserId: String(chObj.broadcaster_user_id),
        username,
        slug,
        avatarUrl,
      };
    }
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
    if (name) userNameCache.set(key, name);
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

export async function subscribeKickEvents(accessToken, broadcasterUserId) {
  const events = ['channel.reward.redemption.updated', 'chat.message.sent'];
  const results = [];
  for (const eventName of events) {
    try {
      const resp = await kickFetch('/events/subscriptions', accessToken, {
        method: 'POST',
        body: JSON.stringify({
          event: eventName,
          broadcaster_user_id: Number(broadcasterUserId) || broadcasterUserId,
          events: [{ name: eventName, version: 1 }],
          method: 'webhook',
        }),
      });
      results.push({ event: eventName, ok: true, data: resp?.data || resp });
    } catch (err) {
      results.push({ event: eventName, ok: false, error: err.message });
    }
  }
  return results;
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
