import crypto from 'node:crypto';
import {
  acceptKickRedemption,
  getKickRedemptions,
  getKickUsernameById,
  getValidStreamerToken,
} from './kick-api.mjs';

export function createAlertHub(db, getKickConfig) {
  // Map<streamerId, Set<http.ServerResponse>>
  const overlayClients = new Map();
  const dashboardClients = new Map();
  // Map<key, lastTriggeredMs>
  const cooldowns = new Map();
  // Map<streamerId, { paused: boolean }>
  const queueState = new Map();
  // Map<streamerId, { count: number, lastAt: number }>
  const comboTracker = new Map();
  // Map<rewardId, lastSoundId>
  const lastMysteryPick = new Map();

  function getState(streamerId) {
    if (!queueState.has(streamerId)) {
      queueState.set(streamerId, { paused: false });
    }
    return queueState.get(streamerId);
  }

  function addSseClient(map, streamerId, res, meta = {}) {
    if (!map.has(streamerId)) map.set(streamerId, new Set());
    res._kbMeta = meta;
    map.get(streamerId).add(res);
    res.on('close', () => {
      const set = map.get(streamerId);
      if (set) {
        set.delete(res);
        if (set.size === 0) map.delete(streamerId);
      }
    });
  }

  function emitSse(map, streamerId, eventName, payload) {
    const set = map.get(streamerId);
    if (!set || set.size === 0) return 0;
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    let sent = 0;
    for (const res of set) {
      try {
        res.write(frame);
        sent += 1;
      } catch {
        set.delete(res);
      }
    }
    return sent;
  }

  function checkCooldown(streamer, reward, bypassCooldown = false) {
    if (bypassCooldown) return { allowed: true };
    const now = Date.now();
    const globalSec = Number(streamer.global_cooldown_sec || 0);
    if (globalSec > 0) {
      const lastGlobal = cooldowns.get(`global:${streamer.id}`) || 0;
      if (now - lastGlobal < globalSec * 1000) {
        return { allowed: false, reason: 'Global cooldown active' };
      }
    }
    if (reward && Number(reward.cooldown_sec || 0) > 0) {
      const lastReward = cooldowns.get(`reward:${reward.id}`) || 0;
      if (now - lastReward < Number(reward.cooldown_sec) * 1000) {
        return { allowed: false, reason: 'Reward cooldown active' };
      }
    }
    cooldowns.set(`global:${streamer.id}`, now);
    if (reward) cooldowns.set(`reward:${reward.id}`, now);
    return { allowed: true };
  }

  function formatTtsText(template, username, userInput, rewardTitle) {
    const cleanInput = String(userInput || '').trim();
    if (!cleanInput) return '';
    return String(template || '{user} says: {input}')
      .replace(/\{user\}/gi, username || 'Viewer')
      .replace(/\{input\}/gi, cleanInput)
      .replace(/\{reward\}/gi, rewardTitle || 'Reward');
  }

  async function pickMysterySound(streamerId, reward) {
    const rawCat = reward?.mystery_category || 'All';
    const scope = rawCat === 'Mine' ? 'mine' : 'all';
    const category = rawCat === 'Mine' ? 'All' : rawCat;
    const pool = await db.listSoundsForStreamer(streamerId, { category, scope });
    if (!pool.length) return null;
    const lastId = lastMysteryPick.get(reward.id);
    const candidates = pool.length > 1 ? pool.filter((s) => s.id !== lastId) : pool;
    const chosen = candidates[Math.floor(Math.random() * candidates.length)] || pool[0];
    if (chosen) lastMysteryPick.set(reward.id, chosen.id);
    return chosen;
  }

  function nextComboCount(streamer) {
    if (streamer.combo_enabled === 0) return 1;
    const now = Date.now();
    const windowMs = Math.max(2, Number(streamer.combo_window_sec ?? 20)) * 1000;
    const prev = comboTracker.get(streamer.id);
    const count = prev && now - prev.lastAt <= windowMs ? prev.count + 1 : 1;
    comboTracker.set(streamer.id, { count, lastAt: now });
    return count;
  }

  async function dispatchSoundAlert({
    streamer,
    reward = null,
    sound = null,
    redeemerUsername = 'Viewer',
    userInput = '',
    cost = 0,
    source = 'dashboard_test',
    kickRedemptionId = '',
    bypassCooldown = false,
  }) {
    const isMystery = Boolean(reward?.is_mystery && !sound);
    const resolvedSound = sound || (isMystery
      ? await pickMysterySound(streamer.id, reward)
      : (reward?.sound_id ? await db.getSoundById(reward.sound_id) : null));
    const state = getState(streamer.id);

    const cd = checkCooldown(streamer, reward, bypassCooldown);
    if (!cd.allowed) {
      return { triggered: false, reason: cd.reason };
    }

    const comboCount = nextComboCount(streamer);
    const redemptionId = 'red-' + crypto.randomUUID();
    const createdAt = Date.now();
    const rewardTitle = reward?.title || resolvedSound?.title || 'Sound Alert';
    const soundTitle = resolvedSound?.title || '';
    const finalCost = cost ?? reward?.cost ?? 0;

    const ttsText = reward?.tts_enabled
      ? formatTtsText(reward.tts_template, redeemerUsername, userInput, reward.title)
      : '';

    const alertPayload = {
      id: redemptionId,
      rewardTitle,
      soundTitle,
      audioUrl: resolvedSound?.audio_url || '',
      imageUrl: reward?.image_url || resolvedSound?.image_url || '',
      volume: Math.min(1.5, Math.max(0, Number(streamer.master_volume ?? 0.85) * Number(resolvedSound?.volume ?? 1.0))),
      maxDurationSec: Number(reward?.max_duration_sec || 15),
      redeemerUsername,
      userInput,
      cost: finalCost,
      accentColor: reward?.background_color || '#53FC18',
      alertStyle: reward?.alert_style && reward.alert_style !== 'inherit' ? reward.alert_style : (streamer.alert_style || 'neon-card'),
      queueMode: streamer.queue_mode || 'queue',
      isMystery,
      comboCount,
      ttsText,
      ttsVoice: streamer.tts_voice || '',
      ttsRate: Number(streamer.tts_rate || 1.0),
      source,
      createdAt,
    };

    if (!state.paused) {
      emitSse(overlayClients, streamer.id, 'alert', alertPayload);
    }

    const [redemption] = await Promise.all([
      db.recordRedemption({
        id: redemptionId,
        streamer_id: streamer.id,
        kick_redemption_id: kickRedemptionId,
        reward_id: reward?.id || null,
        reward_title: rewardTitle,
        sound_id: resolvedSound?.id || null,
        sound_title: soundTitle,
        redeemer_username: redeemerUsername,
        user_input: userInput,
        cost: finalCost,
        status: 'accepted',
        source,
        created_at: createdAt,
      }),
      resolvedSound?.id ? db.incrementSoundPlay(resolvedSound.id) : Promise.resolve(),
    ]);

    emitSse(dashboardClients, streamer.id, 'redemption', { redemption, alert: alertPayload });

    return {
      triggered: true,
      redemption,
      alert: alertPayload,
      overlayClients: overlayClients.get(streamer.id)?.size || 0,
    };
  }

  function sendControl(streamerId, action) {
    const state = getState(streamerId);
    if (action === 'pause') state.paused = true;
    if (action === 'resume') state.paused = false;
    emitSse(overlayClients, streamerId, 'control', { action, paused: state.paused });
    emitSse(dashboardClients, streamerId, 'control', { action, paused: state.paused });
    return { paused: state.paused };
  }

  async function processKickRedemptionEvent(streamer, eventData, source = 'kick_webhook') {
    const kickRedemptionId = String(eventData?.id || '');
    if (source === 'kick_poll' && !kickRedemptionId) {
      return { skipped: true, reason: 'Missing redemption id' };
    }
    if (kickRedemptionId && (await db.hasProcessedKickRedemption(kickRedemptionId))) {
      return { skipped: true, reason: 'Already processed' };
    }
    const status = String(eventData?.status || '').toLowerCase();
    // Process new/pending/unfulfilled or accepted redemptions once
    if (status === 'rejected' || status === 'canceled' || status === 'cancelled') {
      return { skipped: true, reason: `Status is ${status}` };
    }

    const rewardObj = eventData?.reward || {};
    let reward = null;
    if (rewardObj.id) {
      reward = await db.findRewardByKickId(streamer.id, rewardObj.id);
    }
    if (!reward && rewardObj.title) {
      reward = await db.findRewardByTitle(streamer.id, rewardObj.title);
    }
    if (!reward || !reward.is_enabled) {
      return { skipped: true, reason: 'No enabled mapped sound reward' };
    }

    let redeemerUsername = eventData?.redeemer?.username || eventData?.user?.username || '';
    if (!redeemerUsername && eventData?.redeemer?.user_id && streamer.access_token && !streamer.is_demo) {
      try {
        const cfg = await getKickConfig();
        const token = await getValidStreamerToken(db, streamer, cfg);
        redeemerUsername = await getKickUsernameById(token, eventData.redeemer.user_id);
      } catch {
        // Fallback below
      }
    }
    if (!redeemerUsername) redeemerUsername = 'KickViewer';
    const userInput = eventData?.user_input || '';
    const cost = rewardObj.cost ?? reward.cost ?? 0;

    const result = await dispatchSoundAlert({
      streamer,
      reward,
      redeemerUsername,
      userInput,
      cost,
      source,
      kickRedemptionId,
      bypassCooldown: false,
    });

    if (
      result.triggered &&
      streamer.auto_accept_redemptions &&
      kickRedemptionId &&
      (status === 'pending' || status === 'unfulfilled' || !status)
    ) {
      try {
        const cfg = await getKickConfig();
        const token = await getValidStreamerToken(db, streamer, cfg);
        await acceptKickRedemption(token, kickRedemptionId);
      } catch {
        // Non-fatal if redemption was already accepted or scope missing
      }
    }

    return result;
  }

  let pollTimer = null;
  function startBackgroundPoller(intervalMs = 3000) {
    if (pollTimer) return;
    let polling = false;
    async function poll() {
      const cfg = await getKickConfig();
      const streamers = await db.listConnectedStreamers();
      for (const streamer of streamers) {
        try {
          const token = await getValidStreamerToken(db, streamer, cfg);
          const pending = await getKickRedemptions(token, 'pending');
          for (const item of pending) {
            await processKickRedemptionEvent(streamer, item, 'kick_poll');
          }
        } catch (error) {
          if (error.status === 401) await db.flagKickReconnect(streamer);
        }
      }
    }
    pollTimer = setInterval(async () => {
      if (polling) return;
      polling = true;
      try { await poll(); }
      catch { console.warn('[kick] background poll could not complete'); }
      finally { polling = false; }
    }, intervalMs);
    if (typeof pollTimer.unref === 'function') pollTimer.unref();
  }

  let heartbeatTimer = setInterval(() => {
    for (const map of [overlayClients, dashboardClients]) {
      for (const set of map.values()) {
        for (const res of set) {
          try {
            res.write(': ping\n\n');
          } catch {
            set.delete(res);
          }
        }
      }
    }
  }, 20000);
  if (typeof heartbeatTimer.unref === 'function') heartbeatTimer.unref();

  function stopBackgroundPoller() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  return {
    addOverlayClient: (streamerId, res, isPreview = false) => {
      addSseClient(overlayClients, streamerId, res, { isPreview });
      const st = getState(streamerId);
      res.write(`event: hello\ndata: ${JSON.stringify({ paused: st.paused })}\n\n`);
    },
    addDashboardClient: (streamerId, res) => {
      addSseClient(dashboardClients, streamerId, res);
      const st = getState(streamerId);
      res.write(`event: hello\ndata: ${JSON.stringify({ paused: st.paused })}\n\n`);
    },
    getOverlayClientCount: (streamerId) => {
      const set = overlayClients.get(streamerId);
      if (!set) return 0;
      let count = 0;
      for (const client of set) {
        if (!client._kbMeta?.isPreview) count += 1;
      }
      return count;
    },
    getQueueState: (streamerId) => getState(streamerId),
    dispatchSoundAlert,
    sendControl,
    processKickRedemptionEvent,
    startBackgroundPoller,
    stopBackgroundPoller,
  };
}
