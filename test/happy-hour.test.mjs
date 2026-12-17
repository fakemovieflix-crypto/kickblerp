import test from 'node:test';
import assert from 'node:assert/strict';
import { createHappyHour, hourStatus } from '../src/happy-hour.mjs';

function setup() {
  let time = 1000;
  const s = { id: 'channel', access_token: 'mock', happy_hour: '' };
  const rewards = [50,70,90,1,150].map((cost,i) => ({ id: String(i), cost, is_enabled: i !== 4 }));
  const db = {
    async happyHours() { return s.happy_hour ? [s] : []; },
    async getStreamerById() { return { ...s }; },
    async listRewards() {
      return rewards.map(r => ({kick_reward_id:r.id, sound_id:r.id === '2' ? null : 'audio', is_enabled:true}));
    },
    async swapHour(id, before, after) {
      if (before !== s.happy_hour) return false;
      s.happy_hour = after;
      return true;
    }
  };
  const api = {
    async list() { return rewards.map(r => ({...r})); },
    async price(id,cost) {
      assert.ok(s.happy_hour);
      rewards[Number(id)].cost = cost;
    }
  };
  const service = () => createHappyHour(db, async () => api, () => time);
  return { service, api, s, rewards, advance(ms) { time += ms; } };
}

test('only mapped enabled alerts are discounted, then restored after restart', async () => {
  const { service, s, rewards, advance } = setup();
  await service().change(s.id,5);
  assert.equal(hourStatus(s).phase,'active');
  assert.equal(rewards.map(r=>r.cost).join(), '1,1,90,1,150');
  advance(300001);
  await service().tick();
  assert.equal(rewards.map(r=>r.cost).join(), '50,70,90,1,150');
  assert.equal(hourStatus(s),null);
});

test('manual stop retries failed restores and preserves external price changes', async () => {
  const { service, s, rewards, advance, api } = setup();
  await service().change(s.id,15);
  rewards[1].cost = 25;
  const price = api.price;
  api.price = async () => { throw Error('offline'); };
  await service().change(s.id,0);
  assert.equal(hourStatus(s).phase,'retry');
  api.price = price;
  advance(31000);
  await service().tick();
  assert.equal(rewards.map(r=>r.cost).join(), '50,25,90,1,150');
  assert.equal(hourStatus(s),null);
});

test('invalid duration is refused and partial starts roll back', async () => {
  const { service, s, rewards, api } = setup();
  assert.ok(await service().change(s.id, 6));
  const price = api.price;
  api.price = async (id,cost) => {
    if (id === '1' && cost === 1) throw Error('not editable');
    return price(id,cost);
  };
  assert.ok(await service().change(s.id,5));
  assert.equal(rewards[0].cost,50);
  assert.equal(hourStatus(s),null);
});
