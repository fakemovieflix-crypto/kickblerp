import test from 'node:test';
import assert from 'node:assert/strict';
import { createClaimPause, claimStatus, inspectClaims } from '../src/claim-pause.mjs';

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
    async update(id, patch) {
      assert.ok(s.claim_pause);
      calls.push(id);
      Object.assign(list.find(r => r.id === id),patch);
    }
  };
  return {s,list,calls,api,service:()=>createClaimPause(db,async()=>api)};
}

test('pause and resume after restart only change previously open synced rewards', async () => {
  const {s,service,calls,list} = fixture();
  await service().change(s.id,true);
  assert.equal(claimStatus(s),'paused');
  assert.equal(calls.join(), 'a,b,already');
  assert.ok(list.slice(0,4).every(r=>!r.is_enabled));
  assert.ok(list[4].is_enabled);
  await service().change(s.id,false);
  assert.equal(claimStatus(s),'open');
  assert.equal(calls.join(), 'a,b,already,a,b,already');
  assert.equal(list[2].is_paused,true);
  assert.ok(list.slice(0,3).every(r=>r.is_enabled));
  assert.equal(list[3].is_enabled,false);
  assert.ok(list.every(r=>r.cost === 1));
});

test('partial pause and failed resume remain recoverable', async () => {
  const {s,service,api} = fixture();
  const pause = api.update;
  api.update = async (id,on) => { if (id !== 'a') await pause(id,on); };
  assert.ok(await service().change(s.id,true));
  assert.equal(claimStatus(s),'partial');
  api.update = pause;
  await service().change(s.id,true);
  assert.equal(claimStatus(s),'paused');
  api.update = async () => {throw Error('offline')};
  await service().change(s.id,false);
  assert.equal(claimStatus(s),'partial');
  api.update = pause;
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
  const pause = api.update;
  api.update = async () => {};
  await service().change(s.id,true);
  assert.equal(sent.length,0);
  api.update = pause;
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

test('legacy paused rewards can be hidden without a duplicate announcement', async () => {
  const {s,list,api,service} = fixture();
  s.claim_pause = JSON.stringify({phase:'paused',ids:['a','b']});
  list[0].is_paused = list[1].is_paused = true;
  let messages = 0;
  api.announce = async()=>{messages++;};
  await service().change(s.id,true);
  assert.equal(messages,0);
  assert.equal(list[0].is_enabled,false);
  await service().change(s.id,false);
  assert.equal(list[0].is_enabled,true);
  assert.equal(list[0].is_paused,false);
  assert.equal(list[2].is_paused,true);
});

test('Kick permission denial and missing links are visible', async () => {
  const {s,api,service,list} = fixture();
  api.update = async()=>{ throw Object.assign(Error('forbidden'),{status:403}); };
  assert.ok((await service().change(s.id,true)).includes('denied'));
  assert.equal(claimStatus(s),'partial');
  assert.ok(inspectClaims([{is_enabled:1,kick_reward_id:'a'}],list).retry);
  s.claim_pause = '';
  api.list = async()=>[];
  assert.ok((await service().change(s.id,true)).includes('out of date'));
  assert.equal(claimStatus(s),'open');
});

test('offline channel permission check reads active scopes without posting chat',async t=>{
  const {checkChatPermission}=await import('../src/kick-api.mjs');
  const data=[{active:true,scope:'user:read chat:write'},{active:true,scope:['chat:write']},{active:true,scope:'user:read'},{active:false},{active:true}];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://api.kick.com/public/v1/token/introspect');
    assert.equal(options.method,'POST');
    return Response.json({data:data.shift()});
  });
  for(const expected of [true,true,false,false,null]) assert.equal(await checkChatPermission('mock'),expected);
});
