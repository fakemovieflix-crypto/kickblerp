import test from 'node:test';
import assert from 'node:assert/strict';
import { createClaimPause, claimStatus } from '../src/claim-pause.mjs';

function fixture() {
  const s = {id:'channel', access_token:'test', claim_pause:''};
  const list = ['a','b','already','disabled','unlinked'].map(id => ({
    id, is_enabled:id !== 'disabled', is_paused:id === 'already', cost:1
  }));
  const db = {
    async getStreamerById() { return {...s}; },
    async listRewards() { return list.slice(0,4).map(r => ({kick_reward_id:r.id,is_enabled:1})); },
    async swapClaimPause(id, old, next) {
      if (s.claim_pause !== old) return false;
      s.claim_pause = next;
      return true;
    }
  };
  const calls = [];
  const api = {
    async announce() {},
    async list() { return list.map(r => ({...r})); },
    async pause(id, flag) {
      assert.ok(s.claim_pause);
      calls.push(id);
      list.find(r => r.id === id).is_paused = flag;
    }
  };
  return {s,list,calls,api,service:()=>createClaimPause(db,async()=>api)};
}

test('pause and resume after restart only change previously open synced rewards', async () => {
  const {s,service,calls,list} = fixture();
  await service().change(s.id,true);
  assert.equal(claimStatus(s),'paused');
  assert.equal(calls.join(), 'a,b');
  await service().change(s.id,false);
  assert.equal(claimStatus(s),'open');
  assert.equal(calls.join(), 'a,b,a,b');
  assert.equal(list[2].is_paused,true);
  assert.ok(list.every(r=>r.cost === 1));
});

test('partial pause and failed resume remain recoverable', async () => {
  const {s,service,api} = fixture();
  const pause = api.pause;
  api.pause = async (id,on) => { if (id !== 'a') await pause(id,on); };
  assert.ok(await service().change(s.id,true));
  assert.equal(claimStatus(s),'partial');
  api.pause = pause;
  await service().change(s.id,true);
  assert.equal(claimStatus(s),'paused');
  api.pause = async () => {throw Error('offline')};
  await service().change(s.id,false);
  assert.equal(claimStatus(s),'partial');
  api.pause = pause;
  await service().change(s.id,false);
  assert.equal(claimStatus(s),'open');
});

test('chat follows verified changes once and skips failed or repeated transitions', async () => {
  const {s,service,api} = fixture();
  const sent = [];
  api.announce = async flag => {
    assert.equal(claimStatus(s),flag ? 'paused' : 'open');
    sent.push(flag);
  };
  const pause = api.pause;
  api.pause = async () => {};
  await service().change(s.id,true);
  assert.equal(sent.length,0);
  api.pause = pause;
  for (const flag of [true,true,false,false]) await service().change(s.id,flag);
  assert.equal(sent.join(),'true,false');
});

test('chat failure does not undo reward updates', async () => {
  const {s,service,api} = fixture();
  api.announce = null;
  assert.ok((await service().change(s.id,true)).includes('Enable Kick chat'));
  assert.equal(claimStatus(s),'paused');
  api.announce = async () => { throw Error('offline'); };
  assert.ok((await service().change(s.id,false)).includes('delivery'));
  assert.equal(claimStatus(s),'open');
});

test('Kick announcements use the bot only, even when delivery fails', async t => {
  const { announceClaims } = await import('../src/kick-api.mjs');
  const bodies = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.kick.com/public/v1/chat');
    bodies.push(JSON.parse(options.body));
    return Response.json({data:{is_sent:bodies.length < 3}});
  });
  await announceClaims('mock', true);
  await announceClaims('mock', false);
  await assert.rejects(announceClaims('mock', true));
  assert.deepEqual(bodies.map(b => b.type), ['bot','bot','bot']);
  assert.ok(bodies.every(b => !('broadcaster_user_id' in b)));
});
