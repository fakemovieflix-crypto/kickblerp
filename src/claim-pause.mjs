export function claimStatus(s) {
  if (!s.claim_pause) return 'open';
  const { phase, lease } = JSON.parse(s.claim_pause);
  return lease && lease <= Date.now() ? 'partial' : phase;
}

export function createClaimPause(db, connect) {
  const busy = new Set();
  const locked = s => busy.has(s.id) || !!s.claim_pause;
  async function change(id, pause) {
    if (busy.has(id)) return 'A reward update is already running.';
    busy.add(id);
    try {
      const s = await db.getStreamerById(id);
      const old = s.claim_pause ? JSON.parse(s.claim_pause) : null;
      if (old?.lease > Date.now()) return 'A reward update is already running.';
      if ((!pause && !old) || (pause && old?.phase === 'paused')) return;
      if (!s.access_token || s.is_demo || s.kick_reconnect) return 'Reconnect Kick to update rewards.';
      const api = await connect(s);
      const list = await api.list();
      const local = await db.listRewards(id);
      const linked = new Set(local.filter(r => r.is_enabled && r.kick_reward_id).map(r => String(r.kick_reward_id)));
      // Only resume rewards that this channel's pause operation took ownership of.
      const ids = new Set(old?.ids || []);
      if (pause) {
        const eligible = list.filter(r => linked.has(String(r.id)) && r.is_enabled);
        if (eligible.some(r => typeof r.is_paused !== 'boolean')) return 'Kick did not provide a pause status. Try again.';
        for (const r of eligible) if (!r.is_paused) ids.add(String(r.id));
        if (!ids.size && !eligible.length && !local.some(r => r.is_enabled && r.chat_command))
          return 'No enabled synced rewards or chat commands found.';
      }
      const phase = pause ? 'pausing' : 'resuming';
      const snapshot = JSON.stringify({ ids: [...ids], phase, lease: Date.now() + 210000 });
      if (!await db.swapClaimPause(id, s.claim_pause || '', snapshot)) return 'Reward status changed. Refresh and try again.';
      let verified = false;
      try {
        for (const rewardId of ids) {
          const r = list.find(x => String(x.id) === rewardId);
          if (r && r.is_paused !== pause) {
            try { await api.pause(rewardId, pause); } catch { /* Verify the final state below. */ }
          }
        }
        const check = await api.list();
        verified = [...ids].every(rewardId => {
          const r = check.find(x => String(x.id) === rewardId);
          return r ? r.is_paused === pause : !pause && check.length > 0;
        });
        if (pause && check.some(r => linked.has(String(r.id)) && r.is_enabled && !r.is_paused)) verified = false;
      } catch { /* Keep the snapshot for manual recovery. */ }
      const after = verified && !pause ? '' : JSON.stringify({ids:[...ids], phase:verified ? 'paused' : 'partial'});
      if (!await db.swapClaimPause(id, snapshot, after)) throw Error('Reward status changed');
      if (!verified) return 'Kick could not confirm all changes. Check your connection and retry.';
      const status = pause ? 'Reward claiming is paused.' : 'Reward claiming resumed.';
      if (!api.announce) return status + ' Enable Kick chat bot for future announcements.';
      try {
        await api.announce(pause);
      } catch (error) {
        return status + ([401,403].includes(error.status)
          ? ' Reconnect Kick to authorize chat messages.'
          : ' Kick did not confirm bot delivery. Check your Kick app’s bot setup.');
      }
    } finally { busy.delete(id); }
  }
  return { change, locked };
}
