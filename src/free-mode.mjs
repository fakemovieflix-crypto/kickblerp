const durations = [5, 15, 30, 60, 120];
const audiences = ['everyone', 'vip', 'subscriber', 'moderator'];

export function configureFreeMode(input, now = Date.now()) {
  if (input === null) return '';
  if (!durations.includes(input?.minutes) || !Array.isArray(input.roles)) return null;
  const roles = [...new Set(input.roles)];
  if (!roles.length || roles.some(role => !audiences.includes(role)) ||
      (roles.includes('everyone') && roles.length !== 1)) return null;
  return JSON.stringify({ start: now, until: now + input.minutes * 60000, roles });
}

export function activeFreeMode(streamer, now = Date.now()) {
  if (!streamer.free_mode) return null;
  const mode = JSON.parse(streamer.free_mode);
  return mode.start <= now && now < mode.until ? mode : null;
}

export function createBadgeTracker() {
  const recent = new Map();
  const key = (s, user) => JSON.stringify([s.id, String(user.user_id)]);
  function remember(s, user, now = Date.now()) {
    if (!user?.user_id || !Array.isArray(user.identity?.badges)) return;
    const id = key(s, user);
    recent.delete(id);
    recent.set(id, { at: now, badges: user.identity.badges });
    if (recent.size > 20000) recent.delete(recent.keys().next().value);
  }
  function eligible(s, event, now = Date.now()) {
    const mode = activeFreeMode(s, now);
    if (!mode) return false;
    const stamp = event.redeemed_at || event.created_at;
    if (stamp) {
      const time = Date.parse(stamp);
      if (!(time >= Math.floor(mode.start / 1000) * 1000 && time < mode.until)) return false;
    }
    if (mode.roles.includes('everyone')) return true;
    const user = event.redeemer || event.user;
    if (!user?.user_id) return false;
    const cached = recent.get(key(s, user));
    const badges = user.identity?.badges ??
      (cached && now - cached.at < 600000 ? cached.badges : []);
    return Array.isArray(badges) && badges.some(b => mode.roles.includes(String(b?.type).toLowerCase()));
  }
  return { remember, eligible };
}
