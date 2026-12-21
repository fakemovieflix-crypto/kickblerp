import crypto from 'node:crypto';
import {isClaimNotice,NOTICE_TITLE} from './claim-notice.mjs';
import {rewardSize,overlayOpacity} from './reward-size.mjs';
import {
  acceptKickRedemption,
  ensureRewardEvent,
  getKickRedemptions,
  getKickUsernameById,
  getValidStreamerToken,
  rejectKickRedemption,
} from './kick-api.mjs';

export function createAlertHub(db, getKickConfig, overlayVersion) {
  // Map<streamerId, Set<http.ServerResponse>>
  const overlayClients = new Map();
  // Map<key, lastTriggeredMs>
  const cooldowns = new Map();
  const viewerCooldowns = new Map();
  const MAX_VIEWER_COOLDOWNS = 2048;
  const MAX_PENDING_PER_SOURCE = 101;
  const processing = new Set();
  // Map<streamerId, { paused: boolean }>
  const queueState = new Map();
  // Map<streamerId, { count: number, lastAt: number }>
  const comboTracker = new Map();
  // Map<rewardId, lastSoundId>
  const lastMysteryPick = new Map();

  function getOverlayVersionStatus(streamerId) {
    let current=0,outdated=0,unknown=0;
    for(const res of overlayClients.get(streamerId)||[]) {
      if(res.destroyed||res._kbMeta?.isPreview)continue;
      const version=res._kbMeta?.overlayBuild;
      if(!version)unknown++;
      else if(version===overlayVersion)current++;
      else outdated++;
    }
    const connected=current+outdated+unknown;
    return {status:!connected?'disconnected':current===connected?'current':'pending',connected,current,outdated,unknown,latest:overlayVersion||''};
  }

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

  function pruneExpiredCooldowns(now) {
    if (cooldowns.size < 4000) return;
    for (const [k, exp] of cooldowns.entries()) {
      const ts = typeof exp === 'object' ? exp.expiresAt : 0;
      if (ts && ts <= now) cooldowns.delete(k);
    }
  }

  function getCooldownEntry(key) {
    const val = cooldowns.get(key);
    return typeof val === 'object' ? val : (val ? { at: val, expiresAt: 0 } : null);
  }

  function checkCooldown({ streamer, redeemerId, redeemerUsername, bypassCooldown = false }) {
    if (bypassCooldown) return { allowed: true };
    const now = Date.now();
    pruneExpiredCooldowns(now);

    const globalSec = Math.max(0, Number(streamer.global_cooldown_sec || 0));
    if (globalSec > 0) {
      const lastGlobal = getCooldownEntry(`global:${streamer.id}`)?.at || 0;
      if (now - lastGlobal < globalSec * 1000) {
        return { allowed: false, reason: 'Global cooldown active' };
      }
    }

    const viewerSec = Math.min(300, Math.max(0, Number(streamer.reward_viewer_cooldown_sec || 0)));
    if (viewerSec > 0) {
      const identity = redeemerId ? 'id:' + String(redeemerId).slice(0, 80) : 'name:' + String(redeemerUsername || 'Viewer').toLowerCase().slice(0, 80);
      const key = streamer.id + ':' + identity;
      if ((viewerCooldowns.get(key) || 0) > now) return { allowed: false, reason: 'Viewer cooldown active' };
      if (viewerCooldowns.size >= MAX_VIEWER_COOLDOWNS) {
        for (const [k, expiry] of viewerCooldowns) if (expiry <= now) viewerCooldowns.delete(k);
        if (!viewerCooldowns.has(key) && viewerCooldowns.size >= MAX_VIEWER_COOLDOWNS) return { allowed: false, reason: 'Viewer cooldown capacity reached' };
      }
      viewerCooldowns.set(key, now + viewerSec * 1000);
    }
    if (globalSec > 0) cooldowns.set(`global:${streamer.id}`, { at: now, expiresAt: now + globalSec * 1000 });
    return { allowed: true };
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
    redeemerId = '',
    redeemerUsername = 'Viewer',
    userInput = '',
    cost = 0,
    source = 'dashboard_test',
    kickRedemptionId = '',
    bypassCooldown = false,
  }) {
    const isMystery = Boolean(reward?.is_mystery && !sound);
    // Reward queries already join the mapped sound. Avoid a second cloud DB roundtrip.
    const joinedSound = reward?.sound_id && reward.sound_audio_url != null
      ? {id:reward.sound_id,title:reward.sound_title,audio_url:reward.sound_audio_url,volume:reward.sound_volume,image_url:reward.sound_image_url}
      : null;
    const resolvedSound = sound || (isMystery
      ? await pickMysterySound(streamer.id, reward)
      : (joinedSound || (reward?.sound_id ? await db.getSoundById(reward.sound_id) : null)));
    const state = getState(streamer.id);
    const limit = Math.min(12, Math.max(0, Number(streamer.reward_queue_limit || 0)));
    const realClients = [...(overlayClients.get(streamer.id) || [])].filter(res => !res.destroyed && !res._kbMeta?.isPreview);
    const tracked = realClients.filter(res => res._kbMeta?.pendingRewards);
    // No awaits between admission, cooldown reservation, and delivery.
    if (limit && (state.paused || (!bypassCooldown && (!realClients.length || tracked.length !== realClients.length)))) {
      return { triggered: false, reason: state.paused ? 'Queue is paused' : 'Connect or refresh OBS to enable queue protection' };
    }
    if (tracked.some(res => res._kbMeta.pendingRewards.size >= (limit || MAX_PENDING_PER_SOURCE))) {
      return { triggered: false, reason: 'Reward queue is full' };
    }
    const cd = checkCooldown({ streamer, redeemerId, redeemerUsername, bypassCooldown });
    if (!cd.allowed) return { triggered: false, reason: cd.reason };

    const comboCount = nextComboCount(streamer);
    const redemptionId = 'red-' + crypto.randomUUID();
    const createdAt = Date.now();
    const rewardTitle = reward?.title || resolvedSound?.title || 'Sound Alert';
    const soundTitle = resolvedSound?.title || '';
    const finalCost = cost ?? reward?.cost ?? 0;
    const imageUrl = reward ? (reward.image_url || '') : (resolvedSound?.image_url || '');

    const alertPayload = {
      id: redemptionId,
      rewardTitle,
      soundTitle,
      audioUrl: resolvedSound?.audio_url || '',
      imageUrl,
      overlaySize: rewardSize(imageUrl ? streamer.gif_overlay_size : streamer.sound_overlay_size),
      overlayOpacity: overlayOpacity(imageUrl ? streamer.gif_overlay_opacity : streamer.sound_overlay_opacity),
      volume: Math.min(4.5, Math.max(0, Number(streamer.master_volume ?? 0.85) * Number(reward?.fx_volume ?? resolvedSound?.volume ?? 1))),
      bassDb: Number(reward?.bass_db ?? 0),
      pitchSt: Number(reward?.pitch_st ?? 0),
      maxDurationSec: Number(reward?.max_duration_sec || 15),
      redeemerUsername,
      userInput,
      cost: finalCost,
      accentColor: reward?.background_color || '#53FC18',
      alertStyle: reward?.alert_style && reward.alert_style !== 'inherit' ? reward.alert_style : (streamer.alert_style || 'neon-card'),
      overlayPosition: reward?.overlay_position || 'inherit',
      defaultOverlayPosition: streamer.default_overlay_position || 'top-center',
      queueMode: streamer.queue_mode || 'queue',
      isMystery,
      comboCount,
      source,
      createdAt,
    };

    if (!state.paused) {
      for (const res of tracked) res._kbMeta.pendingRewards.add(redemptionId);
      emitSse(overlayClients, streamer.id, 'alert', alertPayload);
    }

    const redemptionEntry = {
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
    };

    const [redemption] = await Promise.all([
      kickRedemptionId ? db.recordRedemption(redemptionEntry) : Promise.resolve(redemptionEntry),
      resolvedSound?.id ? db.incrementSoundPlay(resolvedSound.id) : Promise.resolve(),
    ]);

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
    return { paused: state.paused };
  }

  async function processKickRedemptionEvent(streamer, eventData, source = 'kick_webhook') {
    const kickRedemptionId = String(eventData?.id || '');
    const status=String(eventData?.status||'').toLowerCase();
    if (['rejected','canceled','cancelled'].includes(status)) return {skipped:true,reason:'Status is '+status};
    if (source === 'kick_poll' && !kickRedemptionId) {
      return { skipped: true, reason: 'Missing redemption id' };
    }
    if (!kickRedemptionId) return handleRedemption(streamer, eventData, source, '');
    if (processing.has(kickRedemptionId)) return { skipped: true, reason: 'In progress' };
    processing.add(kickRedemptionId);
    try {
      return await handleRedemption(streamer, eventData, source, kickRedemptionId);
    } finally {
      processing.delete(kickRedemptionId);
    }
  }

  async function handleRedemption(streamer, eventData, source, kickRedemptionId) {
    const receivedAt=Date.now();
    if (kickRedemptionId && (await db.hasProcessedKickRedemption(kickRedemptionId))) {
      return { skipped: true, reason: 'Already processed' };
    }
    const status = String(eventData?.status || '').toLowerCase();

    const rewardObj = eventData?.reward || {};
    // A notice is not a real reward. If Kick unexpectedly accepts a pending claim,
    // reject via its official refund API; never play an alert or accept the claim.
    if(isClaimNotice(streamer,rewardObj)){
      let kickRejected=false;
      if(kickRedemptionId&&streamer.access_token&&!streamer.is_demo&&['','pending','unfulfilled'].includes(status)){
        try{
          const cfg=await getKickConfig();
          const token=await getValidStreamerToken(db,streamer,cfg);
          await rejectKickRedemption(token,kickRedemptionId);
          kickRejected=true;
          await db.recordRedemption({streamer_id:streamer.id,kick_redemption_id:kickRedemptionId,reward_title:NOTICE_TITLE,
            redeemer_username:eventData?.redeemer?.username||'Viewer',cost:rewardObj.cost||0,status:'rejected',source});
        }catch{}
      }
      return {skipped:true,reason:'Pause notice',kickRejected};
    }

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

    const redeemerId = eventData?.redeemer?.user_id ?? eventData?.user?.user_id ?? '';
    let redeemerUsername = eventData?.redeemer?.username || eventData?.user?.username || '';
    if (!redeemerUsername && redeemerId && streamer.access_token && !streamer.is_demo) {
      try {
        let timer;
        try {
          const lookup = async () => {
            const cfg = await getKickConfig();
            const token = await getValidStreamerToken(db, streamer, cfg);
            return getKickUsernameById(token, redeemerId);
          };
          redeemerUsername = await Promise.race([lookup(), new Promise(resolve => {
            timer = setTimeout(() => resolve(''), 350);
          })]);
        } finally { clearTimeout(timer); }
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
      redeemerId,
      redeemerUsername,
      userInput,
      cost,
      source,
      kickRedemptionId,
      bypassCooldown: false,
    });

    if (result.triggered) {
      const eventTime=Date.parse(eventData?.redeemed_at||'');
      const lag=Number.isFinite(eventTime)?Math.max(0,receivedAt-eventTime):null;
      console.info('[kick] redemption dispatch source='+source+' deliveryMs='+(lag??'unknown')+' serverMs='+Math.max(0,result.alert.createdAt-receivedAt));
    }
    if (
      !result.triggered &&
      kickRedemptionId
    ) {
      // Only claim a Kick rejection after the official API confirms it.
      let kickRejected = false;
      if (streamer.auto_accept_redemptions && streamer.access_token && !streamer.is_demo && (status === 'pending' || status === 'unfulfilled' || !status)) {
        try {
          const cfg = await getKickConfig();
          const token = await getValidStreamerToken(db, streamer, cfg);
          await rejectKickRedemption(token, kickRedemptionId);
          kickRejected = true;
        } catch {
          // Leave unresolved redemptions for the streamer's Kick reward queue.
        }
      }
      result.kickRejected = kickRejected;
      await db.recordRedemption({
        streamer_id: streamer.id,
        kick_redemption_id: kickRedemptionId,
        reward_id: reward.id,
        reward_title: reward.title,
        sound_id: reward.sound_id || null,
        sound_title: reward.sound_title || '',
        redeemer_username: redeemerUsername,
        user_input: userInput,
        cost,
        status: kickRejected ? 'rejected' : 'blocked',
        source,
      }).catch(() => {});
    } else if (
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

  async function repairRewardSubscriptions() {
    const cfg=await getKickConfig();
    const streamers=await db.listConnectedStreamers();
    // Sequential: two streamers share the same API and server budget.
    for(const streamer of streamers) {
      if(!streamer.kick_user_id)continue;
      try {
        const token=await getValidStreamerToken(db,streamer,cfg);
        const ok=await ensureRewardEvent(token,streamer.kick_user_id);
        console.info('[kick] reward webhook subscription '+(ok?'verified':'missing'));
      } catch(error) {
        console.warn('[kick] reward webhook verification failed'+(error.status?' status='+error.status:''));
        if(error.status===429)break;
      }
    }
  }

  let pollTimer = null;
  function startBackgroundPoller(intervalMs = 3000) {
    if (pollTimer) return;
    let polling = false;
    async function poll() {
      const cfg = await getKickConfig();
      const streamers = await db.listConnectedStreamers();
      async function pollStreamer(streamer) {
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
      // Same poll interval and calls, bounded independent lanes for the two streamers.
      for (let i=0;i<streamers.length;i+=2) {
        await Promise.allSettled(streamers.slice(i,i+2).map(pollStreamer));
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
    const now = Date.now();
    for (const [key, expiry] of viewerCooldowns) if (expiry <= now) viewerCooldowns.delete(key);
    for (const set of overlayClients.values()) {
      for (const res of set) {
        try {
          res.write(': ping\n\n');
        } catch {
          set.delete(res);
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
    appearance(streamerId,data){const frame='event: appearance\ndata: '+JSON.stringify(data)+'\n\n';for(const res of overlayClients.get(streamerId)||[]){if(!res._kbMeta?.appearance||res.destroyed)continue;try{res.write(frame)}catch{}}},
    fun(streamerId,data){
      let sent=0;
      const frame='event: fun\ndata: '+JSON.stringify(data)+'\n\n';
      for(const res of overlayClients.get(streamerId)||[]){
        if(!res._kbMeta?.fun||res._kbMeta.isPreview||res.destroyed)continue;
        try{res.write(frame);sent++}catch{}
      }
      return sent;
    },
    getFunClientCount(id){let n=0;for(const res of overlayClients.get(id)||[])if(res._kbMeta?.fun&&!res._kbMeta.isPreview&&!res.destroyed)n++;return n},
    context(streamerId,config){
      let sent=0;
      const frame='event: context\ndata: '+JSON.stringify(config)+'\n\n';
      for(const res of overlayClients.get(streamerId)||[]){
        if(!res._kbMeta?.context||res._kbMeta.isPreview||res.destroyed)continue;
        try{res.write(frame);sent++}catch{}
      }
      return sent;
    },
    contextTest(streamerId,config){
      let sent=0;
      const frame='event: context-test\ndata: '+JSON.stringify(config)+'\n\n';
      for(const res of overlayClients.get(streamerId)||[]){
        if(!res._kbMeta?.context||!res._kbMeta?.contextTest||res._kbMeta.isPreview||res.destroyed)continue;
        try{res.write(frame);sent++}catch{}
      }
      return sent;
    },
    getContextClientCount(id){let n=0;for(const res of overlayClients.get(id)||[])if(res._kbMeta?.context&&!res._kbMeta.isPreview&&!res.destroyed)n++;return n},
    cinematic(streamerId,active){
      let sent=0;
      const frame='event: cinematic\ndata: '+JSON.stringify({active})+'\n\n';
      for(const res of overlayClients.get(streamerId)||[]){
        if(!res._kbMeta?.cinematic||res._kbMeta.isPreview||res.destroyed)continue;
        try{res.write(frame);sent++}catch{}
      }
      return sent;
    },
    getCinematicClientCount(id){let n=0;for(const res of overlayClients.get(id)||[])if(res._kbMeta?.cinematic&&!res._kbMeta.isPreview&&!res.destroyed)n++;return n},
    hijack(streamerId,active){
      let sent=0;
      const frame='event: hijack\ndata: '+JSON.stringify({active})+'\n\n';
      for(const res of overlayClients.get(streamerId)||[]){
        if(!res._kbMeta?.hijack||res._kbMeta.isPreview||res.destroyed)continue;
        try{res.write(frame);sent++;}catch{}
      }
      return sent;
    },
    getHijackClientCount: id=>[...(overlayClients.get(id)||[])].filter(res=>res._kbMeta?.hijack&&!res._kbMeta.isPreview&&!res.destroyed).length,
    social(streamerId,data){
      let sent=0;
      const frame='event: social\ndata: '+JSON.stringify(data)+'\n\n';
      for(const res of overlayClients.get(streamerId)||[]){
        if(!res._kbMeta?.social||res._kbMeta.isPreview||res.destroyed||(data.engagement&&!res._kbMeta.engagement))continue;
        try{res.write(frame);if(data.config)res._kbMeta.socialConfigured=true;sent++;}catch{}
      }
      return sent;
    },
    addOverlayClient: (streamerId, res, isPreview = false, social=false, queueAck=false, clientBuild='') => {
      const meta = { isPreview, social, overlayBuild:typeof clientBuild==='string'&&/^[a-f0-9]{20}$/.test(clientBuild)?clientBuild:'' };
      if (queueAck && !isPreview) {
        meta.queueToken = crypto.randomUUID();
        meta.pendingRewards = new Set();
      }
      addSseClient(overlayClients, streamerId, res, meta);
      const st = getState(streamerId);
      res.write(`event: hello\ndata: ${JSON.stringify({ paused: st.paused, queueToken: meta.queueToken, overlayVersion })}\n\n`);
    },
    acknowledgeReward(streamerId, token, id) {
      for (const res of overlayClients.get(streamerId) || []) {
        if (res._kbMeta?.queueToken === token && token) {
          res._kbMeta.pendingRewards.delete(id);
          return true;
        }
      }
      return false;
    },
    getEngagementClientCount: (id) => [...(overlayClients.get(id)||[])].filter(res=>res._kbMeta?.social&&res._kbMeta?.engagement&&!res.destroyed).length,
    getSocialClientCount: (streamerId) => [...(overlayClients.get(streamerId)||[])].filter(res=>res._kbMeta?.social&&!res._kbMeta.isPreview&&!res.destroyed).length,
    getOverlayVersionStatus,
    getOverlayClientCount: streamerId => getOverlayVersionStatus(streamerId).connected,
    getQueueState: (streamerId) => getState(streamerId),
    dispatchSoundAlert,
    sendControl,
    processKickRedemptionEvent,
    repairRewardSubscriptions,
    startBackgroundPoller,
    stopBackgroundPoller,
  };
}
