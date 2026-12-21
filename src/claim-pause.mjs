import {prepareManualChat} from './bot-chat.mjs';
import {isClaimNotice,noticeStatus,showClaimNotice,hideClaimNotice} from './claim-notice.mjs';

// Blank means silent. Only explicit, saved, plain-text announcements are sent.
export function validateClaimMessages(input) {
  const messages = {};
  for (const key of ['pause','resume']) {
    if (typeof input?.[key] !== 'string') throw Error('Enter both message fields (leave blank for silence).');
    const value = input[key].trim();
    if (value) prepareManualChat({message:value});
    messages[key] = value;
  }
  return messages;
}
export function claimMessages(streamer) {
  try { return validateClaimMessages(JSON.parse(streamer?.claim_messages || 'null')); }
  catch { return {pause:'',resume:''}; }
}
const outcome = (warning, announcement='none') => ({warning,announcement});

export function claimStatus(s) {
  if (!s.claim_pause) return 'open';
  const { phase, lease } = JSON.parse(s.claim_pause);
  return lease && lease <= Date.now() ? 'partial' : phase;
}

export function kickClaimError(code) {
  if (code === 401) return 'Kick authorization expired. Reconnect Kick.';
  if (code === 403) return 'Kick denied access. Check reward permissions. Only the app that created a reward can update it.';
  if (code === 429) return 'Kick rate limit reached. Wait a minute and retry.';
  if (code === 404) return 'Kick could not find a reward. Check the channel and sync rewards.';
  return 'Kick could not confirm the change. Check the rewards on Kick before retrying.';
}

function targets(local, list) {
  const linked = new Set(local.filter(r => r.is_enabled && r.kick_reward_id).map(r => String(r.kick_reward_id)));
  const active = list.filter(r => r.is_enabled && linked.has(String(r.id)));
  const outside = list.filter(r => r.is_enabled && !r.is_paused && !linked.has(String(r.id)));
  const missing = [...linked].filter(id => !list.some(r => String(r.id) === id));
  return { active, outside, missing, synced:list.filter(r => linked.has(String(r.id))) };
}

export function inspectClaims(local, list, streamer) {
  const {active, outside, missing, synced} = targets(local,list.filter(r=>!isClaimNotice(streamer,r)));
  const names = rows => rows.slice(0,3).map(r => r.title || r.id).join(', ') + (rows.length > 3 ? '…' : '');
  const off = synced.filter(r => r.is_enabled === false);
  const detail = [synced.length ? 'Kick confirms ' + off.length + ' of ' + synced.length + ' synced rewards disabled.' : 'No synced rewards found on Kick.'];
  if (active.length) detail.push('Enabled on Kick: ' + names(active) + '.');
  if (missing.length) detail.push(missing.length + ' linked rewards missing. Check sync.');
  if (outside.length) detail.push('Outside KickBlerp control: ' + names(outside) + '. Manage these on Kick.');
  const needsNotice=!!streamer?.claim_pause&&!active.length&&!outside.length&&!noticeStatus(streamer,list,local);
  if(streamer?.claim_pause)detail.push(noticeStatus(streamer,list,local)?'Pause notice is visible and paused.':'Pause notice is not confirmed.');
  return { detail:detail.join(' '), retry:active.length > 0||needsNotice, pausedIds:synced.filter(r=>r.is_enabled === false || r.is_paused === true).map(r=>String(r.id)) };
}

export function createClaimPause(db, connect) {
  const busy = new Set();
  const locked = s => busy.has(s.id) || !!s.claim_pause;
  async function change(id, pause) {
    if (busy.has(id)) return outcome('A reward update is already running.');
    busy.add(id);
    try {
      const s = await db.getStreamerById(id);
      const old = s.claim_pause ? JSON.parse(s.claim_pause) : null;
      if (old?.lease > Date.now()) return outcome('A reward update is already running.');
      if (!pause && !old) return outcome('Rewards are already resumed.');
      if (!s.access_token || s.is_demo || s.kick_reconnect) return outcome('Reconnect Kick to update rewards.');
      const api = await connect(s);
      const list = await api.list();
      const local = await db.listRewards(id);
      const useNotice=typeof api.createNotice==='function';
      if(useNotice&&!list.length&&s.claim_notice_id)return outcome('Kick did not return rewards. Check the notice before retrying.');
      const { active, outside, missing, synced } = targets(local, list.filter(r=>!isClaimNotice(s,r)));
      // Legacy pauses used is_paused alone. Never enable a previously disabled reward.
      const legacy = old && !old.hidden ? old.ids || [] : old?.legacy || [];
      const hidden = new Set(old?.hidden || []);
      const keepPaused = new Set(old?.keepPaused || []);
      if (pause) {
        if (missing.length && !old) return outcome('Reward links are out of date. Sync rewards and try again.');
        if (!synced.length) return outcome('No synced Kick rewards found. Check your channel and sync rewards.');
        if (synced.some(r => typeof r.is_enabled !== 'boolean' || typeof r.is_paused !== 'boolean'))
          return outcome('Kick did not return the current reward settings. Try again.');
        if (old?.phase === 'paused' && !active.length && (!useNotice||(!outside.length&&noticeStatus(s,list,local)))) return outcome('Kick confirms the rewards are already off.');
        for (const r of active) {
          const key = String(r.id);
          if (!hidden.has(key) && r.is_paused && !legacy.includes(key)) keepPaused.add(key);
          hidden.add(key);
        }
      }
      const saved = {hidden:[...hidden], keepPaused:[...keepPaused], legacy};
      const phase = pause ? 'pausing' : 'resuming';
      const snapshot = JSON.stringify({ ...saved, phase, lease: Date.now() + 550000 });
      if (!await db.swapClaimPause(id, s.claim_pause || '', snapshot)) return outcome('Reward status changed. Refresh and try again.');
      let verified = false;
      let failure, noticeWarning;
      try {
        if(useNotice&&(!pause||active.length||outside.length))await hideClaimNotice(s,api,list,local);
        const desired = new Map();
        for (const key of hidden) {
          const patch = {is_enabled: !pause};
          if (!pause && keepPaused.has(key)) patch.is_paused = true;
          desired.set(key,patch);
        }
        if (!pause) for (const key of legacy) desired.set(key,{...desired.get(key),is_paused:false});
        const matches = (r, patch) => Object.keys(patch).every(k => r[k] === patch[k]);
        for (const [key,patch] of desired) {
          const r = list.find(x => String(x.id) === key);
          if (r && !matches(r,patch)) {
            try { await api.update(key,patch); } catch (error) { failure ||= error.status; }
          }
        }
        const check = await api.list();
        verified = [...desired].every(([key,patch]) => {
          const r = check.find(x => String(x.id) === key);
          return r ? matches(r,patch) : !pause && check.length > 0;
        });
        if (pause) {
          const result = targets(local,check.filter(r=>!isClaimNotice(s,r)));
          if (result.missing.length || !result.synced.length || result.synced.some(r=>r.is_enabled !== false)) verified = false;
          if(verified&&useNotice){
            try{noticeWarning=await showClaimNotice(db,s,api,check,local)}
            catch(error){noticeWarning='Rewards paused, but the notice could not be safely displayed. '+kickClaimError(error.status)}
          }
        }
      } catch (error) { failure = error.status; }
      const after = verified && !pause ? '' : JSON.stringify({...saved, phase:verified ? 'paused' : 'partial'});
      if (!await db.swapClaimPause(id, snapshot, after)) throw Error('Reward status changed');
      if (!verified) return outcome(kickClaimError(failure));
      if (pause && old?.phase === 'paused') return outcome(noticeWarning||'Synced rewards are now disabled on Kick.');
      const status = pause ? 'Reward claiming is paused.' : 'Reward claiming resumed.';
      const message = claimMessages(s)[pause ? 'pause' : 'resume'];
      if (!message) return outcome(noticeWarning,'skipped');
      if (!api.announce) return outcome(status + ' Enable Kick chat bot for future announcements.','failed');
      try {
        await api.announce(prepareManualChat({message}).content);
        return outcome(noticeWarning,'sent');
      } catch (error) {
        console.warn('Kick bot delivery unconfirmed', error.status || (error.code === 'NO_CHAT_WRITE' ? 'missing_scope' : error.code === 'CHAT_NOT_SENT' ? 'not_sent' : 'unknown'));
        if (error.code === 'NO_CHAT_WRITE') return outcome(status + ' No chat message sent. Enable Kick chat bot to grant chat:write.','failed');
        if (error.code === 'CHAT_NOT_SENT') return outcome(status + ' Kick returned is_sent=false. The bot message was not sent.','failed');
        if (error.status === 401) return outcome(status + ' Chat authorization expired. Reconnect Kick.','failed');
        if (error.status === 403) return outcome(status + ' Kick denied bot chat access (403). Check chat permissions.','failed');
        if (error.status === 429) return outcome(status + ' Kick rate-limited the bot message (429).','failed');
        return outcome(status + ' Kick did not confirm bot delivery' + (error.status ? ' (HTTP ' + error.status + ')' : '') + '.','failed');
      }
    } finally { busy.delete(id); }
  }
  return { change, locked };
}
