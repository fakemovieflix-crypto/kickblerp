// Save Kick's actual prices before the first PATCH. A stale start is rolled back.
export function hourStatus(streamer) {
  if (!streamer.happy_hour) return null;
  const { phase, until, items } = JSON.parse(streamer.happy_hour);
  return { phase, until, ids: items.map(item => item.id) };
}

export function createHappyHour(db, connect, now = Date.now) {
  const busy = new Set();
  async function save(s, value) {
    const next = value ? JSON.stringify(value) : '';
    if (!await db.swapHour(s.id, s.happy_hour || '', next)) throw Error('Hour changed');
    s.happy_hour = next;
  }
  async function restore(s, hour) {
    hour.phase = 'restoring';
    hour.retry = now() + 240000;
    await save(s, hour);
    try {
      const api = await connect(s);
      const list = await api.list();
      if (!list.length) throw Error('No rewards returned');
      for (const item of hour.items) {
        const current = list.find(r => String(r.id) === item.id);
        // Preserve manual price changes made on Kick during the promotion.
        if (Number(current?.cost) === 1) {
          try { await api.price(item.id, item.cost); } catch { /* verify below */ }
        }
      }
      const check = await api.list();
      if (!check.length || hour.items.some(item => {
        const r = check.find(x => String(x.id) === item.id);
        return r && !(Number(r.cost) > 1);
      })) throw Error('Price restoration incomplete');
    } catch {
      hour.phase = 'retry';
      hour.retry = now() + 30000;
      await save(s, hour);
      return false;
    }
    await save(s, null);
    return true;
  }

  async function change(id, minutes, automatic = false) {
    if (busy.has(id)) return 'Price changes are already in progress.';
    busy.add(id);
    try {
      const s = await db.getStreamerById(id);
      const current = s.happy_hour && JSON.parse(s.happy_hour);
      if (minutes === 0) {
        if (!current) return;
        if (automatic && (current.retry || current.until) > now()) return;
        if (['starting','restoring'].includes(current.phase) && current.retry > now())
          return 'Price changes are already in progress.';
        if (!await restore(s, current)) return 'Check your Kick connection. Restoration will retry automatically.';
        return;
      }
      if (![5,15,30,60,120].includes(minutes)) return 'Choose a listed duration.';
      if (current) return 'End the current Happy Hour first.';
      if (!s.access_token || s.is_demo || s.kick_reconnect) return 'Connect Kick first.';
      const local = await db.listRewards(id);
      const mapped = new Set(local.filter(r => r.is_enabled && r.kick_reward_id &&
        (r.sound_id || r.image_url || r.tts_enabled || r.is_mystery)).map(r => String(r.kick_reward_id)));
      const api = await connect(s);
      const items = (await api.list()).filter(r => mapped.has(String(r.id)) &&
        r.is_enabled !== false && r.is_enabled !== 0 && !r.is_paused &&
        Number.isSafeInteger(Number(r.cost)) && Number(r.cost) > 1)
        .map(r => ({ id: String(r.id), cost: Number(r.cost) }));
      if (!items.length) return 'No enabled synced alerts above 1 point. Check your reward mappings.';
      const hour = { phase: 'starting', until: 0, retry: now() + 240000, items };
      await save(s, hour);
      try {
        for (const item of items) await api.price(item.id, 1);
        const check = await api.list();
        if (!items.every(item => check.some(r => String(r.id) === item.id && Number(r.cost) === 1)))
          throw Error('Price verification failed');
      } catch {
        return await restore(s, hour) ? 'Kick could not apply all discounts. Changes rolled back.'
          : 'Could not start. Check Kick prices while restoration retries.';
      }
      await save(s, { phase: 'active', until: now() + minutes * 60000, items });
    } finally { busy.delete(id); }
  }

  async function tick() {
    for (const s of await db.happyHours()) {
      const h = JSON.parse(s.happy_hour);
      if ((h.retry || h.until) <= now()) await change(s.id, 0, true);
    }
  }
  return { change, tick, locked: s => !!s.happy_hour || busy.has(s.id) };
}
